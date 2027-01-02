import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AccountStatus } from '../account/model.js'
import { gatewayName, type SessionStart } from '../agent/contract.js'
import { yieldMemory } from '../agent/oom.js'
import { isAlive, killTree, stopTree } from '../agent/process.js'
import { polledProcessStartedAt, processBelongsToTurn, processStartedAt, turnStartedAt } from '../codex/process.js'
import { lastEvent, listedEntry, outputTail, type CodexSession, type TurnRegistry } from '../codex/turns.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import type { AgentEntry } from '../sessions/agents.js'
import { eventsFile, LOGIN_ARGS, loginCommand, parseAuth, tokenFile, tokenOf, trustFolder } from './home.js'
import { machineSignedIn } from './machine.js'
import { COPILOT } from './name.js'
import { rulesCopies } from './rules.js'
import { pathFolders } from '../paths.js'
import { turnEnv } from '../sessions/orphans.js'
import { protectionRules } from '../sessions/protection.js'
import { outputError, startFailure, type TurnError } from './errors.js'
import { gitLaunch } from '../updates/git-binary.js'

const run = promisify(execFile)

/** The transcript appears with the session's first event, before the model is asked. */
const APPEAR_TIMEOUT_MS = 120_000
const POLL_MS = 500
const STOP_TIMEOUT_MS = 30_000
const GIT_TIMEOUT_MS = 10_000
/** Comma-separated folders; in each the CLI reads `.github/instructions/*.instructions.md` into the system prompt. */
const INSTRUCTION_DIRS = 'COPILOT_CUSTOM_INSTRUCTIONS_DIRS'

/**
 * Chain sessions run without a human: every tool is allowed and `--no-ask-user` takes the question tool away, so a
 * question is the text a turn ends with. Paths outside the session's folder are allowed one by one (`--add-dir`), the
 * main checkout a merge goes into among them. Copilot has no OS sandbox, so there is no `execution.copilot`.
 */
export const SESSION_MODE = 'allow-all-tools'

/**
 * `EVEN_KEEL_COPILOT_BIN`, else Even Keel's own copy of the checked version (`pinned`, BTN-347), else on Windows the
 * `copilot.exe` winget installed (its folder is on the user's PATH only through a link the service may not see), else
 * the native `copilot.exe` of an npm install (its wrappers on the PATH need a shell) in a PATH folder or `%APPDATA%\npm`,
 * else `copilot` on the PATH.
 */
export function resolveCopilotBinary(env: NodeJS.ProcessEnv, pinned?: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch, exists: (path: string) => boolean = existsSync): string {
  if (env.EVEN_KEEL_COPILOT_BIN) return env.EVEN_KEEL_COPILOT_BIN
  if (pinned !== undefined) return pinned
  if (platform !== 'win32') return 'copilot'
  return wingetBinary(env, exists) ?? npmBinary(env, arch, exists) ?? 'copilot'
}

function wingetBinary(env: NodeJS.ProcessEnv, exists: (path: string) => boolean): string | undefined {
  if (env.LOCALAPPDATA === undefined) return undefined
  const winget = win32.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet')
  const link = win32.join(winget, 'Links', 'copilot.exe')
  if (exists(link)) return link
  const packages = win32.join(winget, 'Packages')
  const folder = readdirSafe(packages).find((name) => name.startsWith('GitHub.Copilot_'))
  const native = folder === undefined ? undefined : win32.join(packages, folder, 'copilot.exe')
  return native !== undefined && exists(native) ? native : undefined
}

/** `@github/copilot-win32-<arch>` lies inside `@github/copilot`, or beside it when npm hoisted it. */
function npmBinary(env: NodeJS.ProcessEnv, arch: string, exists: (path: string) => boolean): string | undefined {
  const folders = [...pathFolders(env, 'win32'), ...(env.APPDATA === undefined ? [] : [win32.join(env.APPDATA, 'npm')])]
  const native = ['@github', `copilot-win32-${arch}`, 'copilot.exe']
  const candidates = folders.flatMap((folder) => {
    const modules = win32.join(folder, 'node_modules')
    return [win32.join(modules, '@github', 'copilot', 'node_modules', ...native), win32.join(modules, ...native)]
  })
  return candidates.find(exists)
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

export interface TurnPlace {
  cwd: string
  /** The folders besides `cwd` the session's tools may touch. */
  dirs: string[]
  /** The MCP servers to turn off: the project's, the account's and the plugins' own. */
  disabled: string[]
  /** The folder's git remotes, for the Protection rules of `git push <remote> <flag>`. */
  remotes: string[]
  /** The folder of the copies of the user's rules (`rules.ts`): read, never written by the CLI's tools. */
  rules?: string
}

/**
 * A folder's path as the glob of a permission rule: the CLI (1.0.129) does not start on a rule with a parenthesis in any
 * spelling, and one with `{}` or a bare `[]` denies nothing. `?`, any one character, stands for each of them.
 */
const ruleGlob = (path: string) => path.replace(/[*?()[\]{}]/g, '?')

/**
 * A new session gets its id from Even Keel (`--session-id`) and its task as its name; a resume names the session. The
 * prompt goes on stdin, which the CLI runs non-interactively without `-p`: a Windows command line holds 32,767
 * characters, and a reply starting with `- "question" → answer` is no option there (checked on 1.0.113).
 */
export function turnArgs(start: Pick<SessionStart, 'name' | 'model' | 'effort' | 'mcp' | 'plugins' | 'protection' | 'mainBranch' | 'outsideRepo'>, place: TurnPlace, session: { id: string; resume: boolean }): string[] {
  const { name, model, effort, mcp, plugins = [] } = start
  return [
    '-C',
    place.cwd,
    '--output-format',
    'json',
    '--no-auto-update',
    '--no-ask-user',
    `--${SESSION_MODE}`,
    ...(start.protection === undefined ? [] : protectionRules(start.protection, place.remotes, start.mainBranch, undefined, start.outsideRepo === true).copilot.flatMap(rule => ['--deny-tool', rule])),
    ...(session.resume ? [`--resume=${session.id}`] : ['--session-id', session.id, '--name', name]),
    ...(model === null ? [] : ['--model', model]),
    ...(effort === undefined ? [] : ['--reasoning-effort', effort]),
    ...place.dirs.flatMap((dir) => ['--add-dir', dir]),
    ...(place.rules === undefined ? [] : ['--add-dir', place.rules, '--deny-tool', `write(${ruleGlob(place.rules)}/**)`]),
    // Without the gateway the account's servers stay, and a plugin's own would start as its `.mcp.json` names them.
    ...(mcp === undefined
      ? plugins.flatMap((plugin) => plugin.servers).flatMap((server) => ['--disable-mcp-server', server])
      : ['--disable-builtin-mcps', ...place.disabled.flatMap((server) => ['--disable-mcp-server', server]), ...gatewayArgs(mcp)]),
    ...plugins.flatMap((plugin) => ['--plugin-dir', plugin.dir]),
  ]
}

/**
 * `env` with the `copilot/` folder of each plugin package that has one among the folders the CLI takes custom
 * instructions from; the user's own stay first. The `agent-bridge` package says there that what its hooks add to a tool
 * call is the user's: without it a model took the checkpoint nudge for an injected instruction (EKR-229).
 */
export function withInstructions(env: NodeJS.ProcessEnv, plugins: SessionStart['plugins'] = []): NodeJS.ProcessEnv {
  const own = plugins.map((plugin) => join(plugin.dir, 'copilot')).filter((dir) => existsSync(dir))
  if (own.length === 0) return env
  const given = env[INSTRUCTION_DIRS] ?? ''
  return { ...env, [INSTRUCTION_DIRS]: [...(given.trim() === '' ? [] : [given]), ...own].join(',') }
}

/** The gateway's servers as `--additional-mcp-config` takes them. */
function gatewayArgs(mcp: NonNullable<SessionStart['mcp']>): string[] {
  if (mcp.length === 0) return []
  const servers = Object.fromEntries(mcp.map((server) =>
    // Without its own `timeout` a held call is cut at 3 minutes; `undefined` stays out of the JSON.
    [gatewayName(server), { type: 'http', url: server.url, tools: ['*'], timeout: server.timeout }]))
  return ['--additional-mcp-config', JSON.stringify({ mcpServers: servers })]
}

/**
 * The MCP servers a chain session must not start itself: the project's `.mcp.json`, `.github/mcp.json` and
 * `.vscode/mcp.json`, the account's `mcp-config.json` and every plugin's own, which reach it through the gateway.
 */
export function ownServers(cwd: string, home: string, plugins: SessionStart['plugins'] = []): string[] {
  const names = new Set<string>()
  const files = [join(cwd, '.mcp.json'), join(cwd, '.github', 'mcp.json'), join(cwd, '.vscode', 'mcp.json'), join(home, 'mcp-config.json')]
  for (const file of files) for (const name of serversIn(file)) names.add(name)
  for (const plugin of plugins) for (const name of plugin.servers) names.add(name)
  return [...names]
}

function serversIn(file: string): string[] {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const servers = value.mcpServers ?? value.servers
    return typeof servers === 'object' && servers !== null ? Object.keys(servers) : []
  } catch {
    return []
  }
}

/** The turn is over once the CLI wrote its `result` line, the last of `--output-format json`. */
export function turnEnded(stdout: string): boolean {
  const event = lastEvent(stdout)
  return event?.type === 'result'
}

/** The session a turn ran in, from its `result` line; `undefined` until the turn is over. */
export function sessionOf(stdout: string): string | undefined {
  for (const line of stdout.split('\n').reverse()) {
    const event = parse(line)
    if (event?.type === 'result' && typeof event.sessionId === 'string') return event.sessionId
  }
  return undefined
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

export class CopilotCli {
  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly registry: TurnRegistry,
    /** Who the folder's GitHub user is (EKR-171); none — the status names no account. */
    private readonly github?: GithubUsers,
  ) {}

  async launch(home: AccountHome, start: SessionStart): Promise<string> {
    const { name, cwd } = start
    const sessionId = randomUUID()
    const turn = await this.turn(home, start, cwd, { id: sessionId, resume: false }, notice('copilot.startFailed', { task: name, cwd }))
    this.registry.save({ sessionId, name, cwd, account: home.key, startedAt: turn.at, pid: turn.pid, out: turn.out })
    return sessionId
  }

  /** Copilot resumes in the session's own folder, whatever `start.cwd` says. */
  async resume(home: AccountHome, sessionId: string, start: SessionStart): Promise<string> {
    const session = await this.registry.get(sessionId)
    if (session === undefined) throw fail('copilot.unknownSession', { session: sessionId })
    const { name, cwd } = session
    const turn = await this.turn(home, start, cwd, { id: sessionId, resume: true }, notice('copilot.resumeFailed', { task: name, cwd }))
    const { stopped: _, ...kept } = session
    this.registry.save({ ...kept, account: home.key, pid: turn.pid, out: turn.out })
    return sessionId
  }

  async stop(sessionId: string): Promise<void> {
    const session = await this.registry.get(sessionId)
    if (session === undefined || session.stopped === true) return
    const ours = async () => processBelongsToTurn(await processStartedAt(session.pid), turnStartedAt(session.out), APPEAR_TIMEOUT_MS)
    if ((await this.turnLive(session)) && (await ours())) {
      if (!(await stopTree(session.pid, ours, { termMs: STOP_TIMEOUT_MS }))) throw fail('copilot.stillRunning', { session: sessionId })
    }
    this.registry.save({ ...session, stopped: true })
  }

  async sessions(home: AccountHome): Promise<AgentEntry[]> {
    const sessions = await this.registry.list(home.key)
    return Promise.all(sessions.map((session) => listedEntry(session, (each) => this.turnLive(each), turnEnded, COPILOT)))
  }

  async error(home: AccountHome, sessionId: string): Promise<TurnError | undefined> {
    const session = await this.registry.get(sessionId)
    if (session === undefined || session.account !== home.key || await this.turnLive(session)) return undefined
    const text = outputError(await outputTail(session.out))
    if (text === undefined) return undefined
    const info = await stat(session.out).catch(() => undefined)
    return info === undefined ? undefined : { at: info.mtime.toISOString(), text, since: turnStartedAt(session.out) }
  }

  /** `copilot --version`: `GitHub Copilot CLI 1.0.98.` */
  async version(env: NodeJS.ProcessEnv, binary = this.bin()): Promise<string> {
    return (await run(binary, ['--version'], { env, timeout: this.timeoutMs, windowsHide: true })).stdout
  }

  /** The folder's token, else the CLI's own sign-in; its account is the GitHub user of the token or the sign-in's login. */
  async authStatus(home: AccountHome): Promise<AccountStatus> {
    const token = tokenOf(home.dir)
    const machine = token === null ? await machineSignedIn(this.bin(), this.envOf(home), home.dir, this.timeoutMs) : null
    const status = parseAuth(token, machine?.signedIn ?? null)
    const signIn = token !== null ? { token } : machine?.login == null ? null : { login: machine.login }
    const account = signIn === null ? undefined : await this.github?.idOf(signIn)
    return account === undefined ? status : { ...status, account }
  }

  terminalLogin(home: AccountHome): string | undefined {
    return tokenOf(home.dir) === null ? loginCommand(this.bin(), home.dir) : undefined
  }

  /**
   * The CLI's own device sign-in. Without a credential store its plaintext fallback needs a terminal, so the page
   * gives a signed-out folder `terminalLogin`; this piped login is only for the CLI's contract.
   */
  login(home: AccountHome): ChildProcessWithoutNullStreams {
    return spawn(this.bin(), [...LOGIN_ARGS], { env: this.envOf(home), windowsHide: true, stdio: 'pipe' })
  }

  async logout(home: AccountHome): Promise<void> {
    await rm(tokenFile(home.dir), { force: true })
  }

  private async turnLive(session: CodexSession): Promise<boolean> {
    return isAlive(session.pid) && !turnEnded(await outputTail(session.out))
      && processBelongsToTurn(await polledProcessStartedAt(session.pid), turnStartedAt(session.out), APPEAR_TIMEOUT_MS)
  }

  /**
   * A turn is a detached process writing its JSON events into a file, as Codex's is. The session's id is known before
   * it starts; the turn has started once the session's transcript has the turn's prompt or the process is over.
   */
  private async turn(home: AccountHome, start: SessionStart, cwd: string, session: { id: string; resume: boolean }, failure: Notice): Promise<{ pid: number; out: string; at: number }> {
    const main = await mainCheckout(cwd)
    // Only the main checkout a merge goes into: a built-in task's attachments are copies in `cwd` (BTN-1538).
    const dirs = main === null ? [] : [main]
    const env = turnEnv(this.envOf(home), start)
    let rules: string | undefined
    try {
      trustFolder(home.dir, main ?? cwd)
      const copies = rulesCopies(env, home.dir, start.ruleFiles)
      Object.assign(env, copies.env)
      rules = copies.dir
    } catch (error) {
      throw new NoticeError({ ...failure, detail: (error as Error).message }, { cause: error })
    }
    const place: TurnPlace = { cwd, dirs, disabled: ownServers(cwd, home.dir, start.plugins), remotes: await remotesOf(cwd), rules }
    const at = Date.now()
    const out = this.registry.turnFile(start.name, at)
    const transcript = eventsFile(home.dir, session.id)
    const before = session.resume ? await size(transcript) : 0
    const fd = openSync(out, 'a')
    const bin = this.bin()
    let exited = false
    let spawnError: NodeJS.ErrnoException | undefined
    let child
    try {
      child = spawn(bin, turnArgs(start, place, session), { cwd, env: withInstructions(env, start.plugins), detached: true, stdio: ['pipe', fd, fd], windowsHide: true })
      child.on('error', (error) => {
        spawnError = error
        exited = true
      })
      child.on('exit', () => (exited = true))
      // An early CLI exit can close stdin during the write. Its diagnostic is in the turn file below.
      child.stdin!.on('error', () => {}).end(start.prompt)
      child.unref()
      yieldMemory(child.pid)
    } catch (error) {
      throw new NoticeError({ ...failure, detail: (error as Error).message }, { cause: error })
    } finally {
      closeSync(fd)
    }
    const deadline = at + APPEAR_TIMEOUT_MS
    for (;;) {
      const text = await outputTail(out)
      if (child.pid !== undefined && ((await size(transcript)) > before || (exited && sessionOf(text) === session.id))) return { pid: child.pid, out, at }
      if (exited || Date.now() > deadline) {
        if (!exited && child.pid !== undefined) await killTree(child.pid)
        throw new NoticeError(startFailure(failure, text, bin, spawnError))
      }
      await delay(POLL_MS)
    }
  }
}

/** The main checkout of the repository `cwd` is in (itself, for the checkout); `null` — `cwd` is not in one. */
async function mainCheckout(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await gitIn(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    return dirname(stdout.trim())
  } catch {
    return null
  }
}

async function remotesOf(cwd: string): Promise<string[]> {
  return gitIn(cwd, 'remote').then(({ stdout }) => stdout.split(/\s+/).filter(Boolean), () => [])
}

function gitIn(cwd: string, ...args: string[]): Promise<{ stdout: string }> {
  const { command, env } = gitLaunch()
  return run(command, ['-C', cwd, ...args], { env, timeout: GIT_TIMEOUT_MS, windowsHide: true })
}

async function size(file: string): Promise<number> {
  return stat(file).then(
    (info) => info.size,
    () => 0,
  )
}
