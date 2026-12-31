import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { appendFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AccountStatus } from '../account/model.js'
import { gatewayName, type OneTurn, type OneTurnAnswer, type SessionMcp, type SessionStart } from '../agent/contract.js'
import { npmCliBinary, thisMachine, type BinaryMachine, type NpmCli } from '../agent/npm-global.js'
import { runWithInput } from '../agent/oneturn.js'
import { yieldMemory } from '../agent/oom.js'
import { runToFile } from '../agent/output-file.js'
import { passedSkillFolders } from '../agent/projectRules.js'
import { isAlive, killTree, stopTree } from '../agent/process.js'
import { polledProcessStartedAt, processBelongsToTurn, processStartedAt, turnStartedAt } from '../codex/process.js'
import { lastEvent, listedEntry, outputTail, type CodexSession, type TurnRegistry } from '../codex/turns.js'
import { parseJsonc } from '../jsonc.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import { binaryPath, samePath } from '../paths.js'
import type { AgentEntry } from '../sessions/agents.js'
import { credentialTable } from './credentials-v2.js'
import { sessionList, sessionRows, sessionStamp } from './db.js'
import { errorV1, standingRetry, type TurnError } from './errors-v2.js'
import { authFile, copilotTokenOf, databaseFile, keepOwnInstructions, parseAuth, readAuth } from './home.js'
import { answerOnQuestion, COPILOT_QUESTION } from './login.js'
import { OPENCODE } from './name.js'
import { turnEnv } from '../sessions/orphans.js'
import { protectionRules } from '../sessions/protection.js'
import { plainRules } from '../tools/ruleDelivery.js'
import { clearDeadLocks } from './locks.js'
import { OpenCodeLog } from './log.js'
import { copyBeforeMove, copyBeforeMoveNow } from './move.js'
import { missingPlugins, ownPlugin, pluginFiles, pluginFolders, type PluginEntry } from './plugins.js'
import { OPENCODE_PACKAGE, platformPrefix } from './release.js'
import { rulesAbove } from './rules-v2.js'
import { LOGIN_METHODS_V2, replaceTableKey, signedInSince, signOut, type AuthCommand } from './sign-ins-v2.js'
import { foldSession } from './transcript.js'
import { MajorVersions } from './version.js'
import { BackgroundWaits, waitsForJobs } from './waits.js'
import { readCatalogue, sessionWindow, windowConfig, type SessionWindow } from './window.js'

const run = promisify(execFile)

/** The first event comes with the model's first chunk, which a thinking model may take a while to send. */
const APPEAR_TIMEOUT_MS = 120_000
/**
 * A resume names its session, so it waits for no event: only this long for an early exit's diagnostic. OpenCode
 * retries a limit that is still on in silence (BTN-1678).
 */
const RESUME_GRACE_MS = 5_000
const POLL_MS = 500
const STOP_TIMEOUT_MS = 30_000
export { hungEntry, TURN_HANG_MS } from '../sessions/silence.js'
import { hungEntry } from '../sessions/silence.js'
export const LOG_SILENCE_MS = 30_000
const STREAM_ERROR_EVENT = 'even_keel_stream_error'

/**
 * Chain sessions run without a human: OpenCode's tools are allowed by default and an `ask` is rejected on its own in
 * `run`, so the session never hangs on one. A rejected `ask` ends the turn unless `CONTINUE_ON_DENY` is set, which
 * every config of Even Keel's turns carries. A merge into the main checkout from a worktree is `external_directory`,
 * which is allowed for chain sessions (`sessionConfig`).
 */
export const SESSION_MODE = 'default'

/**
 * A rejected `ask` (OpenCode's default `read` rules ask for `*.env` and `*.env.*`) and a dismissed question end the
 * turn without it: the session would stand waiting with no question (EKR-119). With it the model gets the rejection
 * as the tool's error and goes on. A Protection `deny` never ends the turn either way. OpenCode 2 always goes on and
 * takes the key for an unknown one, so its config has none.
 */
const CONTINUE_ON_DENY = { experimental: { continue_loop_on_deny: true } }

/**
 * OpenCode 2 runs `auth`, `models` and `session` through a background service on one port of the machine, and the folder
 * of a second account gets an error there (BTN-2318); with this each call has a private server of its own. `run` starts
 * no service but joins one that is already up, whose environment is not the turn's: neither its config nor Protection.
 */
const STANDALONE = '--standalone'

/** The sign-ins the page offers, as `opencode providers login` of 1.x takes them through a pipe (BTN-214). */
export const LOGIN_METHODS: Readonly<Record<string, readonly string[]>> = {
  chatgpt: ['-p', 'openai', '-m', 'ChatGPT Pro/Plus (headless)'],
  copilot: ['-p', 'github-copilot', '-m', 'Login with GitHub Copilot'],
}

/**
 * The npm install of OpenCode: the native binary is in `<prefix>-<windows|linux|darwin>-<arch>` (`platformPrefix`), with
 * `-baseline` and `-musl` builds. The postinstall picks the build for the CPU; without it the plain build goes first.
 */
export function openCodeNpm(platform: NodeJS.Platform, arch: string, major = 2): NpmCli {
  const base = `${platformPrefix(major)}-${platform === 'win32' ? 'windows' : platform}-${arch}`
  const x64 = arch === 'x64'
  const natives = platform === 'linux'
    ? (x64 ? [base, `${base}-baseline`, `${base}-musl`, `${base}-baseline-musl`] : [base, `${base}-musl`])
    : (x64 ? [base, `${base}-baseline`] : [base])
  const file = platform === 'win32' ? 'bin/opencode.exe' : 'bin/opencode'
  return { wrapper: major >= 2 ? OPENCODE_PACKAGE : 'opencode-ai', bin: 'bin/opencode.exe', natives: natives.map((pkg) => ({ pkg, file })) }
}

/**
 * `EVEN_KEEL_OPENCODE_BIN`, else Even Keel's own copy of the checked version (`pinned`, BTN-347), else a global npm
 * install's native binary (`npmCliBinary`: its PATH entry is a wrapper on Windows and a placeholder wherever npm ran no
 * postinstall), OpenCode 2's before 1.x's, else `opencode` on the PATH.
 */
export function resolveOpenCodeBinary(env: NodeJS.ProcessEnv, pinned?: string, machine: BinaryMachine = thisMachine()): string {
  if (env.EVEN_KEEL_OPENCODE_BIN) return env.EVEN_KEEL_OPENCODE_BIN
  if (pinned !== undefined) return pinned
  const installed = (major: number) => npmCliBinary(openCodeNpm(machine.platform, machine.arch, major), env, machine.platform, machine.runnable)
  return installed(2) ?? installed(1) ?? 'opencode'
}

/**
 * A new session is titled with its task, so its own TUI shows it by name; a resume names the session instead. The
 * prompt goes on stdin, as `Agent.write`'s does: a Windows command line holds 32,767 characters, and a reply starting
 * with `- "question" → answer` is no option there. The run's effort is the model's `--variant`.
 *
 * OpenCode 2 has no such flag and takes the effort as a part of the model, `-m provider/model#effort`. With no model
 * chosen it goes on `ran`, the one the resumed session ran on; a new session has none, and its effort is dropped, since
 * OpenCode 2 refuses it alone.
 */
export function turnArgs(start: Pick<SessionStart, 'name' | 'model' | 'effort'>, resumeId?: string, { major = 1, ran = null }: { major?: number; ran?: string | null } = {}): string[] {
  const { name, model, effort } = start
  const target = resumeId === undefined ? ['--title', name] : ['-s', resumeId]
  if (major >= 2) {
    const chosen = effort === undefined ? model : (model ?? ran)
    const ref = chosen === null || effort === undefined ? chosen : `${chosen}#${effort}`
    return ['run', '--format', 'json', ...(ref === null ? [] : ['-m', ref]), ...target, STANDALONE]
  }
  return ['run', '--format', 'json', ...(model === null ? [] : ['-m', model]), ...(effort === undefined ? [] : ['--variant', effort]), ...target]
}

/**
 * The config a chain session gets on top of the account's and the project's (`OPENCODE_CONFIG_CONTENT`): the
 * gateway's servers and none of the project's own, the skills and the OpenCode plugins of the project's plugin
 * packages, `external_directory` allowed, which a merge into the main checkout from a worktree needs, and the
 * session's window, if Even Keel sets one (`windowConfig`). The built-in config hook reapplies Protection after
 * agent-specific permissions have been merged; the built-in `user-env` plugin gives the session's commands the user's
 * XDG folders back. `instructions` — the rules files without masks (BTN-2185): OpenCode reads none itself, adds them to
 * the account's own list and puts their text into the system prompt of every request, so a compaction loses none.
 * `marks` — the folder of the plugins' load marks, given for OpenCode 2, whose plugins are other ones (`plugins.ts`) and
 * which turns the project's servers off by policy: it skips an `mcp` entry of `enabled` alone.
 */
export function sessionConfig(start: Pick<SessionStart, 'mcp' | 'plugins' | 'protection' | 'outsideRepo'>, projectServers: string[], skillDirs: string[], plugins: PluginEntry[] = [], window?: SessionWindow, instructions: string[] = [], marks?: string): string {
  const huly = start.mcp?.filter(server => server.plugin === 'huly' || server.name === 'huly').map(gatewayName)
  const rules = protectionRules(start.protection, [], undefined, huly, start.outsideRepo === true).opencode
  const permission = {
    external_directory: 'allow',
    ...(rules.bash.length > 0 ? { bash: Object.fromEntries(rules.bash.map(pattern => [pattern, 'deny'])) } : {}),
    ...Object.fromEntries(rules.tools.map(tool => [tool, 'deny'])),
  }
  const config: Record<string, unknown> = { $schema: 'https://opencode.ai/config.json', permission, ...(marks === undefined ? CONTINUE_ON_DENY : {}) }
  if (start.mcp !== undefined) {
    const gateway = Object.fromEntries(start.mcp.map((server) => [gatewayName(server), remoteServer(server, marks === undefined ? 1 : 2)]))
    const own = projectServers.filter((name) => !Object.hasOwn(gateway, name))
    config.mcp = marks === undefined ? { ...Object.fromEntries(own.map((name) => [name, { enabled: false }])), ...gateway } : { servers: gateway }
    if (marks !== undefined && own.length > 0) config.policies = own.map((name) => denied('mcp.use', name))
  }
  if (skillDirs.length > 0) config.skills = { paths: skillDirs }
  if (instructions.length > 0) config.instructions = instructions
  const overlay = rules.bash.length > 0 || rules.tools.length > 0 ? [ownPlugin('protection', { ...rules }, marks)] : []
  config.plugin = [...plugins, ownPlugin('user-env', {}, marks), ...overlay]
  if (window !== undefined) Object.assign(config, windowConfig(window))
  return JSON.stringify(config)
}

/**
 * A gateway server's entry. Its own `timeout` lifts 1.x's 60 s cut of a call; the one number there bounds the connection
 * and the list of tools too. OpenCode 2 waits 12 hours for a call by default and has a key for each, so only the calls'
 * one is set, in the version's own form: it reads 1.x's number as all three (BTN-2433).
 */
function remoteServer({ url, timeout }: SessionMcp, major: number) {
  if (major >= 2) return { type: 'remote', url, ...(timeout !== undefined && { timeout: { execution: timeout } }) }
  return { type: 'remote', url, enabled: true, ...(timeout !== undefined && { timeout }) }
}

/** The tools `Agent.write`'s turn may not use: it only reads, with Read, Grep and Glob. */
const WRITE_DENIED = ['edit', 'bash', 'webfetch', 'websearch', 'task', 'todowrite', 'skill', 'external_directory']
/**
 * The same for OpenCode 2, which has more tools that write or go outside and may bring new ones: only the reading ones
 * are allowed, the last rule that matches wins.
 */
const READ_ALLOWED = { '*': 'deny', read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' }, glob: 'allow', grep: 'allow' }

/**
 * OpenCode 2's way to `--pure`, a flag it does not have, and to MCP servers turned off: it skips an `mcp` entry of
 * `enabled` alone. A policy covers what the project's and the account's folders bring, and leaves the built-in plugins.
 */
const WRITE_POLICIES = [denied('plugin.use', '*'), denied('mcp.use', '*')]

/** A statement of OpenCode 2's `policies`. */
function denied(action: 'plugin.use' | 'mcp.use', resource: string) {
  return { action, resource, effect: 'deny' }
}

/**
 * `Agent.write`: one read-only turn with no one to answer it (the changelog, BTN-209), the prompt on stdin. `--pure`
 * loads no external plugin; the session it leaves in the account's database is deleted after it (`writeConfig`).
 */
export function writeArgs(model: string | null, major = 1): string[] {
  return ['run', major >= 2 ? STANDALONE : '--pure', '--format', 'json', '--title', 'Even Keel', ...(model === null ? [] : ['-m', model])]
}

/** The config of `Agent.write`'s turn: every tool but reading denied, and the project's own MCP servers off. */
export function writeConfig(projectServers: string[], major = 1): string {
  const config: Record<string, unknown> = {
    $schema: 'https://opencode.ai/config.json',
    ...(major >= 2 ? { permission: READ_ALLOWED } : { permission: Object.fromEntries(WRITE_DENIED.map((tool) => [tool, 'deny'])), ...CONTINUE_ON_DENY }),
  }
  if (major >= 2) config.policies = WRITE_POLICIES
  else if (projectServers.length > 0) config.mcp = Object.fromEntries(projectServers.map((name) => [name, { enabled: false }]))
  return JSON.stringify(config)
}

/**
 * The text of `writeArgs`' last step and every step's tokens and cost; the events do not name the model, so it is the
 * one asked for. Throws with the provider's words when the turn failed.
 */
export function parseWriteAnswer(stdout: string, model: string | null, durationMs: number): OneTurnAnswer {
  let texts: string[] = []
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let cost = 0
  const count = (value: unknown) => (typeof value === 'number' ? value : 0)
  for (const line of stdout.split('\n')) {
    const event = parse(line)
    const part = event?.part as Record<string, unknown> | undefined
    if (event?.type === 'error') throw new Error(errorOf(event.error))
    if (event?.type === 'step_start') texts = []
    if (event?.type === 'text' && typeof part?.text === 'string' && part.text.trim() !== '') texts.push(part.text.trim())
    if (event?.type !== 'step_finish') continue
    const used = (part?.tokens ?? {}) as Record<string, unknown>
    const cache = (used.cache ?? {}) as Record<string, unknown>
    tokens.input += count(used.input)
    tokens.output += count(used.output) + count(used.reasoning)
    tokens.cacheRead += count(cache.read)
    tokens.cacheWrite += count(cache.write)
    cost += count(part?.cost)
  }
  if (texts.length === 0) throw new Error('the turn ended with no message')
  return { text: texts.join('\n\n'), spend: { model, tokens, cost, durationMs } }
}

function errorOf(error: unknown): string {
  const value = errorV1((error ?? {}) as Record<string, unknown>, Date.now()) as { name?: unknown; data?: { message?: unknown } }
  if (typeof value.data?.message === 'string' && value.data.message !== '') return value.data.message
  return typeof value.name === 'string' ? value.name : 'the turn failed'
}

/**
 * The MCP servers a project's own `opencode.json(c)` declares, by name. OpenCode 2 reads the configs of every folder
 * above too, so a worktree inside the main checkout gets the servers of both; the home folder is not the project's.
 */
export function projectServers(cwd: string, major = 1, home: string = homedir()): string[] {
  const names = new Set<string>()
  for (const folder of major >= 2 ? foldersBelow(cwd, home) : [cwd]) {
    for (const file of ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')]) {
      let text: string
      try {
        text = readFileSync(join(folder, file), 'utf8')
      } catch {
        continue
      }
      for (const name of serverNames(parseJsonc(text)?.mcp)) names.add(name)
    }
  }
  return [...names]
}

/** `cwd` and the folders above it, up to `home` without it or to the root. */
function foldersBelow(cwd: string, home: string): string[] {
  const folders = [cwd]
  for (let next = dirname(cwd); next !== folders.at(-1) && !samePath(next, home); next = dirname(next)) folders.push(next)
  return folders
}

/** The names in a config's `mcp`: the servers themselves in 1.x's form, `servers` beside a `timeout` in OpenCode 2's. */
function serverNames(mcp: unknown): string[] {
  if (!isObject(mcp)) return []
  const isServer = (value: unknown) => isObject(value) && (value.type === 'local' || value.type === 'remote' || typeof value.enabled === 'boolean')
  return Object.entries(mcp).flatMap(([name, value]) => {
    if (isServer(value) || (name !== 'servers' && name !== 'timeout')) return [name]
    return name === 'servers' && isObject(value) ? Object.keys(value) : []
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The session id of a turn, from the first event of `opencode run --format json` that carries one. */
export function sessionOf(stdout: string): string | undefined {
  for (const line of stdout.split('\n')) {
    const event = parse(line)
    if (typeof event?.sessionID === 'string' && event.sessionID !== '') return event.sessionID
  }
  return undefined
}

/** The session a turn's arguments resume (`turnArgs`' `-s`), `undefined` for a new one. */
function resumedId(args: string[]): string | undefined {
  const at = args.indexOf('-s')
  return at < 0 ? undefined : args[at + 1]
}

/**
 * The reason of a turn that failed with nothing in its file: a spawn that never ran gives its error (BTN-1505), else
 * whether the process exited or lived on silent.
 */
export function silentTurnDetail({ exited, spawnError, waitedMs }: { exited: boolean; spawnError: string; waitedMs: number }): string {
  if (spawnError !== '') return spawnError
  return exited ? 'the opencode process exited with no output' : `the opencode process was alive but wrote nothing for ${Math.round(waitedMs / 1000)} s`
}

/**
 * The turn's last event says it is over: an error, or a step that finished for any reason but a tool call. A turn that
 * `waited` for its background jobs (`waitsForJobs`) may go on after such a step: only an error or its exit ends it.
 */
export function turnEnded(stdout: string, waited = false): boolean {
  const event = lastEvent(stdout)
  if (event?.type === 'error') return true
  const part = event?.part as Record<string, unknown> | undefined
  return !waited && event?.type === 'step_finish' && part?.reason !== 'tool-calls'
}

/** Whether the model has begun a step of the turn: OpenCode 2 sets every plugin up before the first one. */
export function stepStarted(stdout: string): boolean {
  return stdout.split('\n').some((line) => parse(line)?.type === 'step_start')
}

/** The error a turn of the session ended or stands on, read from the end of its output: it is always the last event. */
export function turnError(tail: string, sessionId: string): TurnError | undefined {
  const event = lastEvent(tail)
  if (event?.sessionID !== sessionId || typeof event.timestamp !== 'number') return undefined
  if (!['error', STREAM_ERROR_EVENT].includes(String(event.type))) return standingRetry(event)
  const error = event.error
  return { at: event.timestamp, error: typeof error === 'object' && error !== null ? errorV1(error as Record<string, unknown>, event.timestamp) : {} }
}

/** The turn cannot go on though its process lives: a stream that failed in silence, or a wait OpenCode 2 cannot sit out. */
function stuck(tail: string): boolean {
  const event = lastEvent(tail)
  return event?.type === STREAM_ERROR_EVENT || standingRetry(event) !== undefined
}

/** `opencode models`: one `<provider>/<model>` a line, the models of the providers the account is signed in to. */
export function parseModels(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[^\s/]+\/\S+$/.test(line))
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

interface StartedTurn {
  session: string
  pid: number
  out: string
  at: number
}

/** The CLI a turn runs on. */
interface TurnBinary {
  binary: string
  major: number
}

function copyFailed(home: AccountHome, error: unknown): NoticeError {
  return fail('opencode.copyFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
}

/**
 * A turn whose process exited at once on "database is locked": another OpenCode process of the folder held
 * `opencode.db` while it opened it (EKR-160). It wrote no event and left no session row, else the turn would have
 * been taken, so starting it again once delivers the prompt once.
 */
class LockedStart extends NoticeError {}

const DATABASE_LOCKED = /database is locked/i
const LOCKED_RETRY_MS = 2_000

export class OpenCodeCli {
  private readonly logs = new OpenCodeLog()
  private readonly waits = new BackgroundWaits()
  /** When the last sign-in through OpenCode 2 began, by the account folder (`undoLogin`). */
  private readonly loginsAt = new Map<string, number>()
  private holds = 0
  /** Calls of `counted` under way. */
  private calls = 0

  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly registry: TurnRegistry,
    /** Who the GitHub user of a `github-copilot` sign-in is (EKR-171); none — the status names no account. */
    private readonly github?: GithubUsers,
    /** The major version of the binary turns run on, read once a build. */
    private readonly major: Pick<MajorVersions, 'of' | 'now'> = new MajorVersions(
      (binary, env) => this.version(env, binary),
      (binary, env) => execFileSync(binary, ['--version'], { env, timeout: this.timeoutMs, windowsHide: true, encoding: 'utf8' }),
    ),
    /** The copy of 1.x its sessions finish on (`PreviousCopy`). */
    private readonly previous: () => string | undefined = () => undefined,
  ) {}

  /**
   * No new turn starts till the returned function is called: the machine's own OpenCode is being moved to 2 (BTN-2730).
   * Sessions are left as they are.
   */
  hold(): () => void {
    this.holds++
    let held = true
    return () => {
      if (held) this.holds--
      held = false
    }
  }

  /** A turn is under way: a call of the CLI, or a session's detached process at work. */
  async busy(): Promise<boolean> {
    if (this.calls > 0) return true
    for (const session of this.registry.unfinished()) {
      if (await this.turnLive(session) && !stuck(await outputTail(session.out))) return true
    }
    return false
  }

  private refuseHeld(): void {
    if (this.holds > 0) throw fail('agent.opencodeMoving', {})
  }

  /** `call` refused while held, and counted as under way till it ends. */
  private async counted<T>(call: () => Promise<T>): Promise<T> {
    this.refuseHeld()
    this.calls++
    try {
      return await call()
    } finally {
      this.calls--
    }
  }

  launch(home: AccountHome, start: SessionStart): Promise<string> {
    return this.counted(() => this.launchTurn(home, start))
  }

  resume(home: AccountHome, sessionId: string, start: SessionStart): Promise<string> {
    return this.counted(() => this.resumeTurn(home, sessionId, start))
  }

  write(home: AccountHome, turn: OneTurn): Promise<OneTurnAnswer> {
    return this.counted(() => this.writeTurn(home, turn))
  }

  private async launchTurn(home: AccountHome, start: SessionStart): Promise<string> {
    const { name, cwd } = start
    const window = sessionWindow(await readCatalogue(home.dir), start.model, start.contextWindow)
    const failure = notice('opencode.startFailed', { task: name, cwd })
    const on = await this.turnBinary(home, cwd, failure)
    const turn = await this.turn(home, start, on, (major) => turnArgs(start, undefined, { major }), cwd, failure, window)
    const kept = window === undefined ? {} : { contextWindow: window.window }
    this.registry.save({ sessionId: turn.session, name, cwd, account: home.key, startedAt: turn.at, pid: turn.pid, out: turn.out, ...kept, major: on.major })
    return turn.session
  }

  /**
   * OpenCode resumes in the session's own folder, whatever `start.cwd` says, and with the window it started with: a
   * live edit of the setting reaches only new sessions. A session of 1.x goes on with 1.x while its copy is there.
   */
  private async resumeTurn(home: AccountHome, sessionId: string, start: SessionStart): Promise<string> {
    const session = await this.registry.get(sessionId)
    if (session === undefined) throw fail('opencode.unknownSession', { session: sessionId })
    const { name, cwd } = session
    let model = start.model
    if (model === null) {
      const rows = await sessionRows(home.dir, sessionId)
      model = rows === undefined ? null : foldSession(rows.messages, []).model
    }
    const window = sessionWindow(await readCatalogue(home.dir), model, session.contextWindow)
    // Only a hung turn is still live here: two processes must not write one session.
    await this.endTurn(session)
    const failure = notice('opencode.resumeFailed', { task: name, cwd })
    const on = await this.turnBinary(home, cwd, failure, session.major ?? 1)
    const turn = await this.turn(home, start, on, (major) => turnArgs(start, sessionId, { major, ran: model }), cwd, failure, window)
    if (turn.session !== sessionId) throw fail('opencode.otherSession', { task: name, asked: sessionId, got: turn.session })
    const { stopped: _, ...kept } = session
    this.registry.save({ ...kept, account: home.key, pid: turn.pid, out: turn.out, major: on.major })
    return sessionId
  }

  async stop(sessionId: string): Promise<void> {
    const session = await this.registry.get(sessionId)
    if (session === undefined || session.stopped === true) return
    await this.endTurn(session)
    this.registry.save({ ...session, stopped: true })
  }

  async sessions(home: AccountHome): Promise<AgentEntry[]> {
    const sessions = await this.registry.list(home.key)
    return Promise.all(
      sessions.map(async (session) => {
        const entry = await listedEntry(session, (each) => this.turnLive(each), (tail) => turnEnded(tail) || stuck(tail), OPENCODE)
        const live = entry.pid !== undefined
        if (live && stuck(await outputTail(session.out))) return { ...entry, status: 'idle' }
        const changed = live ? await lastChange(home, session) : undefined
        if (changed !== undefined && Date.now() - changed >= LOG_SILENCE_MS) {
          const error = await this.logs.error(join(home.dir, 'data', 'opencode', 'log', 'opencode.log'), session.sessionId, Math.max(changed, turnStartedAt(session.out) ?? 0))
          // Recheck after the log read: another event or a changed row means the turn is no longer silent.
          if (error !== undefined && await lastChange(home, session) === changed && await this.turnLive(session)) {
            await appendFile(session.out, `\n${JSON.stringify({ type: STREAM_ERROR_EVENT, sessionID: session.sessionId, timestamp: error.at, error: { ...error.error, evenKeelStreamError: true } })}\n`)
            return { ...entry, status: 'idle' }
          }
        }
        return changed === undefined ? entry : hungEntry(entry, changed, Date.now())
      }),
    )
  }

  /** `writeArgs`' turn; its session leaves the account's database after it, so no transcript counts it as a chain session's. */
  private async writeTurn(home: AccountHome, { cwd, prompt, model, timeoutMs }: OneTurn): Promise<OneTurnAnswer> {
    keepOwnInstructions(home.dir)
    clearDeadLocks(home.dir)
    const major = await this.majorOf(home, cwd)
    await this.beforeMove(home, major)
    const env = { ...this.envOf(home), PWD: cwd, OPENCODE_CONFIG_CONTENT: writeConfig(projectServers(cwd), major) }
    const started = Date.now()
    const stdout = await runWithInput(this.bin(), writeArgs(model, major), prompt, { cwd, env, timeoutMs })
    const session = sessionOf(stdout)
    if (session !== undefined) {
      const standalone = major >= 2 ? [STANDALONE] : []
      await run(this.bin(), ['session', 'delete', session, ...standalone], { cwd, env, timeout: this.timeoutMs, windowsHide: true }).catch(() => {})
    }
    return parseWriteAnswer(stdout, model, Date.now() - started)
  }

  /**
   * `opencode models` in the account's folders: only the providers it is signed in to. Through a file, since the command
   * writes line by line and ends in `process.exit()`: a pipe not read in time gave 86 models of 364.
   */
  async models(home: AccountHome): Promise<string[]> {
    // An empty list says nothing about the account, and its caller asks again.
    if (this.holds > 0) return []
    const major = await this.majorOf(home, home.dir)
    await this.beforeMove(home, major)
    // OpenCode 2 reads the config of the folder it runs in: the service's own is not the account's.
    const cwd = major >= 2 ? { cwd: home.dir } : {}
    return parseModels(await runToFile(this.bin(), ['models', ...(major >= 2 ? [STANDALONE] : [])], { env: this.envOf(home), timeoutMs: this.timeoutMs, ...cwd }))
  }

  /** The first command of OpenCode 2 in a folder moves its database for good: none runs before the copy is made. */
  private async beforeMove(home: AccountHome, major: number): Promise<void> {
    if (major < 2) return
    await copyBeforeMove(home.dir).catch((error: unknown) => {
      throw copyFailed(home, error)
    })
  }

  /** The errors the session's turns ended on, oldest first (`turnError`). */
  async turnErrors(sessionId: string): Promise<TurnError[]> {
    const session = await this.registry.get(sessionId)
    if (session === undefined) return []
    const tails = await Promise.all((await this.registry.turnFiles(session)).map(outputTail))
    return tails.flatMap((tail) => turnError(tail, sessionId) ?? [])
  }

  /** `opencode --version`: `1.18.25`. */
  async version(env: NodeJS.ProcessEnv, binary = this.bin()): Promise<string> {
    return (await run(binary, ['--version'], { env, timeout: this.timeoutMs, windowsHide: true })).stdout
  }

  /** The account of a folder signed in to `github-copilot` is its GitHub user, whatever other providers it holds. */
  async authStatus(home: AccountHome): Promise<AccountStatus> {
    const auth = readAuth(home.dir)
    const token = copilotTokenOf(auth)
    const account = token === null ? undefined : await this.github?.idOf({ token })
    const status = parseAuth(auth)
    return account === undefined ? status : { ...status, account }
  }

  /** A device sign-in (`LOGIN_METHODS`, `LOGIN_METHODS_V2`): the page shows the link and the code OpenCode prints. */
  login(home: AccountHome, method: string | undefined): ChildProcessWithoutNullStreams {
    const args = method === undefined ? undefined : LOGIN_METHODS[method]
    if (method === undefined || args === undefined) throw fail('login.method', { method: method ?? '', known: Object.keys(LOGIN_METHODS) })
    this.refuseHeld()
    keepOwnInstructions(home.dir)
    const env = this.envOf(home)
    if (this.majorForLogin(home, env) >= 2) {
      try {
        copyBeforeMoveNow(home.dir)
      } catch (error) {
        throw copyFailed(home, error)
      }
      this.loginsAt.set(home.dir, Date.now())
      return spawn(this.bin(), ['auth', 'login', ...LOGIN_METHODS_V2[method]!, STANDALONE], { cwd: home.dir, env, windowsHide: true, stdio: 'pipe' })
    }
    const child = spawn(this.bin(), ['providers', 'login', ...args], { env, windowsHide: true, stdio: 'pipe' })
    if (method === 'copilot') answerOnQuestion(child, COPILOT_QUESTION)
    return child
  }

  /**
   * Signing out of every provider is dropping the account's credentials: `auth.json` and, in a folder OpenCode 2 keeps
   * them in its table, each of them by its command. The file goes last: a failed sign-out changes nothing on 1.x's side.
   */
  async logout(home: AccountHome): Promise<void> {
    try {
      const table = credentialTable(databaseFile(home.dir))
      if (table !== undefined && table.credentials.length > 0 && (await this.onV2(home))) await signOut(home.dir, table.credentials, this.auth(home))
    } catch (error) {
      throw fail('opencode.signOutFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
    }
    await rm(authFile(home.dir), { force: true })
  }

  /** `Agent.undoLogin`: signs out what the last sign-in brought; the provider's credential before it becomes active again. */
  async undoLogin(home: AccountHome): Promise<boolean> {
    const since = this.loginsAt.get(home.dir)
    if (since === undefined || !(await this.onV2(home))) return false
    await signOut(home.dir, signedInSince(home.dir, since), this.auth(home))
    return true
  }

  /** `Agent.replaceKey`: a folder OpenCode 2 has not run in yet takes the key from `auth.json` at its first run. */
  async replaceKey(home: AccountHome, key: string): Promise<boolean> {
    try {
      if (!(await this.onV2(home))) return false
      await replaceTableKey(home.dir, key, this.auth(home))
      return true
    } catch (error) {
      throw fail('opencode.keyFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
    }
  }

  /** The folder's sign-ins are in OpenCode 2's table and its binary is 2.x: only it writes there. */
  private async onV2(home: AccountHome): Promise<boolean> {
    return credentialTable(databaseFile(home.dir)) !== undefined && (await this.majorOf(home, home.dir)) >= 2
  }

  private auth(home: AccountHome): AuthCommand {
    return (args, input = '') => runWithInput(this.bin(), ['auth', ...args, STANDALONE], input, { cwd: home.dir, env: this.envOf(home), timeoutMs: this.timeoutMs })
  }

  /** A binary that is not there goes on to the spawn, whose own error the page knows how to word. */
  private majorForLogin(home: AccountHome, env: NodeJS.ProcessEnv): number {
    try {
      return this.major.now(binaryPath(this.bin(), env, home.dir) ?? this.bin(), env)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 1
      throw fail('login.startFailed', {}, { detail: (error as Error).message }, { cause: error })
    }
  }

  private async turnLive(session: CodexSession): Promise<boolean> {
    if (!isAlive(session.pid)) return false
    const tail = await outputTail(session.out)
    if (turnEnded(tail) && turnEnded(tail, await this.waits.has(session.out))) return false
    return processBelongsToTurn(await polledProcessStartedAt(session.pid), turnStartedAt(session.out), APPEAR_TIMEOUT_MS)
  }

  private async endTurn(session: CodexSession): Promise<void> {
    if (!(await this.turnLive(session))) return
    const ours = async () => processBelongsToTurn(await processStartedAt(session.pid), turnStartedAt(session.out), APPEAR_TIMEOUT_MS)
    if (!(await ours())) return
    if (!(await stopTree(session.pid, ours, { termMs: STOP_TIMEOUT_MS }))) throw fail('opencode.stillRunning', { session: session.sessionId })
  }

  /**
   * A turn is a detached process writing its JSON events into a file, as Codex's is. OpenCode takes its working folder
   * from `PWD` before the process's own, so `PWD` is set too. The session id is in its first event; a turn that sends
   * none yet is found in the account's database by its title. A resume takes its own id once the process outlives
   * `RESUME_GRACE_MS`. OpenCode 2 goes on without a plugin it could not load, with a warning in its log only, so its
   * turn is taken once every plugin of ours has left its load mark (`missingPlugins`) and killed when the model began
   * without one.
   */
  private async turn(home: AccountHome, start: SessionStart, { binary, major }: TurnBinary, argsOf: (major: number) => string[], cwd: string, failure: Notice, window: SessionWindow | undefined): Promise<StartedTurn> {
    await this.beforeMove(home, major)
    const marks = major >= 2 ? await mkdtemp(join(tmpdir(), 'even-keel-plugins-')) : undefined
    const args = argsOf(major)
    try {
      return await this.startTurn(home, start, binary, args, cwd, failure, window, marks)
    } catch (error) {
      if (!(error instanceof LockedStart)) throw error
      await delay(LOCKED_RETRY_MS)
      return await this.startTurn(home, start, binary, args, cwd, failure, window, marks)
    } finally {
      if (marks !== undefined) await rm(marks, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** The CLI of a turn; `ran` — the major version a resumed session's last turn ran on. */
  private async turnBinary(home: AccountHome, cwd: string, failure: Notice, ran?: number): Promise<TurnBinary> {
    try {
      const current = { binary: this.bin(), major: await this.majorOf(home, cwd) }
      const previous = ran !== undefined && ran < 2 && current.major >= 2 ? this.previous() : undefined
      return previous === undefined ? current : { binary: previous, major: 1 }
    } catch (error) {
      throw new NoticeError({ ...failure, detail: (error as Error).message }, { cause: error })
    }
  }

  private majorOf(home: AccountHome, cwd: string): Promise<number> {
    const env = this.envOf(home)
    return this.major.of(binaryPath(this.bin(), env, cwd) ?? this.bin(), env)
  }

  private async startTurn(home: AccountHome, start: SessionStart, binary: string, args: string[], cwd: string, failure: Notice, window: SessionWindow | undefined, marks: string | undefined): Promise<StartedTurn> {
    keepOwnInstructions(home.dir)
    clearDeadLocks(home.dir)
    const { entries, outdated } = marks === undefined ? { entries: pluginFiles(start), outdated: [] } : pluginFolders(start, marks)
    if (outdated.length > 0) throw fail('opencode.pluginsOutdated', { task: start.name, plugins: outdated })
    const above = marks === undefined ? [] : rulesAbove(cwd)
    if (above.length > 0) entries.push(ownPlugin('own-rules', { above }, marks))
    const instructions = plainRules(start.ruleFiles, cwd).map((rule) => rule.path)
    const config = sessionConfig(start, projectServers(cwd, marks === undefined ? 1 : 2), skillDirs(start, cwd), entries, window, instructions, marks)
    const at = Date.now()
    const out = this.registry.turnFile(start.name, at)
    const fd = openSync(out, 'a')
    let exited = false
    let spawnError = ''
    let child
    try {
      child = spawn(binary, args, {
        cwd,
        env: { ...turnEnv(this.envOf(home), start), PWD: cwd, OPENCODE_CONFIG_CONTENT: config },
        detached: true,
        stdio: ['pipe', fd, fd],
        windowsHide: true,
      })
      child.on('error', (error) => {
        exited = true
        spawnError = error.message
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
    const resumed = resumedId(args)
    const deadline = at + (resumed === undefined || marks !== undefined ? APPEAR_TIMEOUT_MS : RESUME_GRACE_MS)
    for (;;) {
      const text = await readFile(out, 'utf8').catch(() => '')
      const session = sessionOf(text) ?? (resumed === undefined ? await this.titled(home, start.name, cwd, at) : undefined)
      // Read after the output: the plugins are set up before the first step, so a step in it settles a missing mark.
      const missing = marks === undefined ? [] : missingPlugins(config, marks)
      const over = exited || turnEnded(text, waitsForJobs(text))
      if (missing.length > 0 && (stepStarted(text) || (!over && Date.now() > deadline))) {
        if (!exited && child.pid !== undefined) await killTree(child.pid)
        throw new NoticeError({ ...notice('opencode.pluginsNotLoaded', { task: start.name, plugins: missing }), detail: text.trim().slice(-500) })
      }
      // A turn that ended before its first step is taken as it is: its own error is the reason to show.
      const settled = missing.length === 0 || over
      if (session !== undefined && child.pid !== undefined && settled) return { session, pid: child.pid, out, at }
      // A resume knows its session: a live silent process is OpenCode retrying the API, and the hang check watches it.
      if (resumed !== undefined && !exited && child.pid !== undefined && settled && Date.now() > at + RESUME_GRACE_MS) return { session: resumed, pid: child.pid, out, at }
      if (exited || Date.now() > deadline) {
        if (!exited && child.pid !== undefined) await killTree(child.pid)
        const detail = text.trim().slice(-500) || silentTurnDetail({ exited, spawnError, waitedMs: Date.now() - at })
        throw exited && DATABASE_LOCKED.test(text) ? new LockedStart({ ...failure, detail }) : new NoticeError({ ...failure, detail })
      }
      await delay(POLL_MS)
    }
  }

  private async titled(home: AccountHome, title: string, cwd: string, since: number): Promise<string | undefined> {
    const found = (await sessionList(home.dir)).find((session) => session.title === title && session.createdAt >= since && samePath(session.directory, cwd))
    return found?.id
  }
}

/**
 * The last sign of a turn's life: a row of its session changed, or an event written into its output; `undefined` when
 * the database could not be read this time (a WAL checkpoint), so one failed read does not take the turn for hung.
 */
async function lastChange(home: AccountHome, session: CodexSession): Promise<number | undefined> {
  const [rows, out] = await Promise.all([sessionStamp(home.dir, session.sessionId), stat(session.out).catch(() => undefined)])
  return rows === undefined ? undefined : Math.max(rows, out?.mtimeMs ?? 0)
}

/**
 * The plugin packages' `skills/`, the project's own skill folders `OPENCODE_DISABLE_EXTERNAL_SKILLS` drops along with
 * `~/.claude/skills` and `~/.agents/skills` (OpenCode 1.18.25, BTN-340), and `~/.agents/skills` back: Even Keel links
 * the user's own skills there (`linkAgentSkills`, BTN-1691).
 */
export function skillDirs(start: Pick<SessionStart, 'plugins'>, cwd: string, home: string = homedir()): string[] {
  const own = passedSkillFolders(OPENCODE).map((folder) => join(cwd, ...folder.split('/')))
  return [...(start.plugins ?? []).map((plugin) => join(plugin.dir, 'skills')), ...own, join(home, '.agents', 'skills')].filter((dir) => existsSync(dir))
}
