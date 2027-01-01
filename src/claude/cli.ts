import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { AccountHome } from '../account/homes.js'
import { KeychainCredentials } from '../account/keychain.js'
import type { TokenEvents, TokenProcess } from '../account/login-run.js'
import { parseAuthStatus, type AccountStatus } from '../account/model.js'
import { gatewayName, type OneTurn, type OneTurnAnswer, type SessionMcp, type SessionStart } from '../agent/contract.js'
import { execFailure } from '../agent/exec-failure.js'
import { npmCliBinary, thisMachine, type BinaryMachine, type NpmCli } from '../agent/npm-global.js'
import { runWithInput, stdoutOf } from '../agent/oneturn.js'
import { yieldMemory } from '../agent/oom.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import { binaryPath, pathsOf, samePath } from '../paths.js'
import { blockedAsk, blockedOn, launchedModel, launchedSettings, parseAgents, parseSessionRecord, withLiveRecords, type AgentEntry, type SessionRecord } from '../sessions/agents.js'
import { newestExtensionBinary } from '../sessions/paths.js'
import { commandLineFits, promptMentions, writePromptParts } from '../sessions/prompt-file.js'
import { rareEvents } from '../sessions/rare.js'
import { TranscriptTail } from '../sessions/tail.js'
import { withToolHint } from '../sessions/tool-hint.js'
import type { TurnSpend } from '../state.js'
import { CallTimeout, FolderCalls, QueueWait, type Launch } from './calls.js'
import { contextArgs } from './context.js'
import { daemonReply } from './daemon-reply.js'
import { answerLine, organizationIn } from './debug-log.js'
import { keptResume } from './kept-job.js'
import { FolderListings } from './listing.js'
import { openLoginBrowser } from './login-browser.js'
import { mentionPictures } from './pictures.js'
import { daemonVersionOf, noDaemonIn } from './release.js'
import { RENEW_ARGS, RenewFirst, usesOtherCredentials } from './renew-first.js'
import { watchRenewal } from './renewal.js'
import { runSetupToken } from './setup-token.js'
import { descendantsOf, killLeftovers, leftoversAfterStop, sessionProcessAlive } from './tree.js'

const run = promisify(execFile)

const APPEAR_TIMEOUT_MS = 30_000
const APPEAR_POLL_MS = 250
const EXIT_POLL_MS = 100
const CLOCK_SKEW_MS = 5_000
const WARM_TIMEOUT_MS = 3 * 60_000
/**
 * The wait for the folder counts. `/usage` goes ahead of the waiting calls (BTN-635), but still waits for the running
 * one, which under the start's load may be slow. Under the 5-minute poll, which is not hurried.
 */
const USAGE_TIMEOUT_MS = 2 * 60_000

/** The npm install of Claude Code: the native binary is in `@anthropic-ai/claude-code-<platform>-<arch>[-musl]`. */
export function claudeNpm(platform: NodeJS.Platform, arch: string): NpmCli {
  const wrapper = '@anthropic-ai/claude-code'
  const file = platform === 'win32' ? 'claude.exe' : 'claude'
  const base = `${wrapper}-${platform}-${arch}`
  const natives = platform === 'linux' ? [base, `${base}-musl`] : [base]
  return { wrapper, bin: 'bin/claude.exe', natives: natives.map((pkg) => ({ pkg, file })) }
}

/**
 * `EVEN_KEEL_CLAUDE_BIN`, else Even Keel's own copy of the checked version (`pinned`), else the installed CLI: the
 * native installer's, a global npm install's native binary (`npmCliBinary`: its PATH entry is a wrapper on Windows and
 * a placeholder wherever npm ran no postinstall), the newest VS Code extension's, `claude` on the PATH.
 */
export function resolveClaudeBinary(env: NodeJS.ProcessEnv, pinned?: string, machine: BinaryMachine = thisMachine()): string {
  if (env.EVEN_KEEL_CLAUDE_BIN) return env.EVEN_KEEL_CLAUDE_BIN
  if (pinned !== undefined) return pinned
  const { platform, home, runnable } = machine
  const paths = pathsOf(platform)
  const file = platform === 'win32' ? 'claude.exe' : 'claude'
  const standalone = paths.join(home, '.local', 'bin', file)
  if (runnable(standalone)) return standalone
  const npm = npmCliBinary(claudeNpm(platform, machine.arch), env, platform, runnable)
  if (npm !== undefined) return npm
  const extensions = paths.join(home, '.vscode', 'extensions')
  let dirs: string[] = []
  try {
    dirs = readdirSync(extensions)
  } catch {
    return 'claude'
  }
  const newest = newestExtensionBinary(dirs)
  if (newest === undefined) return 'claude'
  return paths.join(extensions, newest, 'resources', 'native-binary', file)
}

/** `claude plugin marketplace update`: the CLI fetches the marketplace into the configuration folder `env` names. */
export async function updateMarketplace(env: NodeJS.ProcessEnv, marketplace: string, timeoutMs: number, binary = resolveClaudeBinary(env)): Promise<void> {
  await run(binary, ['plugin', 'marketplace', 'update', marketplace], { env, timeout: timeoutMs, windowsHide: true })
}

/** `claude plugin marketplace add <dir>`: the configuration folder `env` names learns a marketplace kept in a folder. */
export async function addMarketplace(env: NodeJS.ProcessEnv, dir: string, timeoutMs: number, binary = resolveClaudeBinary(env)): Promise<void> {
  await run(binary, ['plugin', 'marketplace', 'add', dir], { env, timeout: timeoutMs, windowsHide: true })
}

export class ClaudeCli {
  private readonly listings = new FolderListings()
  private readonly renewFirst = new RenewFirst(process.platform === 'darwin' ? new KeychainCredentials() : null)

  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly calls = new FolderCalls(),
    private readonly log: (line: string) => void = () => {},
    private readonly settle?: (hurried: boolean) => Promise<boolean>,
  ) {}

  /** `priority` — a listing the chain waits on (a launch, a resume, a stop) goes ahead of the folder's waiting calls. */
  async agents(home: AccountHome, priority = false): Promise<AgentEntry[]> {
    const records = await liveRecords(home)
    // A session of a daemon started before the raise gets it here; what it starts afterwards inherits it.
    for (const record of records) yieldMemory(record.pid)
    const ask = async () => (await this.call(home, ['agents', '--json', '--all'], undefined, 16 * 1024 * 1024, this.timeoutMs, priority)).stdout
    const stdout = await this.listings.stdout(home.dir, this.bin(), records, priority, ask)
    return withJobFiles(home, withLiveRecords(parseAgents(stdout, home.key), records))
  }

  /** The chain's own listing within `wait`: ahead of the waiting calls, and tried again after a timeout in the queue. */
  private listIn(home: AccountHome, wait: QueueWait): Promise<AgentEntry[]> {
    return wait.call(() => this.agents(home, true))
  }

  /** `claude --version`: `2.1.303 (Claude Code)`. */
  async version(env: NodeJS.ProcessEnv, binary = this.bin()): Promise<string> {
    return (await run(binary, ['--version'], { env, timeout: this.timeoutMs, windowsHide: true })).stdout
  }

  async authStatus(home: AccountHome): Promise<AccountStatus> {
    const stdout = await this.call(home, ['auth', 'status', '--json']).then(
      (result) => result.stdout,
      (error: unknown) => {
        const output = (error as { stdout?: string }).stdout ?? ''
        if (output.trim() === '') throw new Error(`claude auth status in ${home.key}: ${callFailure(error)}`, { cause: error })
        return output
      },
    )
    return parseAuthStatus(stdout)
  }

  async usage(home: AccountHome, cwd: string): Promise<string> {
    try {
      const args = ['-p', '/usage', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']
      return (await this.call(home, args, cwd, undefined, USAGE_TIMEOUT_MS, true)).stdout
    } catch (error) {
      throw new Error(callFailure(error), { cause: error })
    }
  }

  /** `claude -p /context`: a local command, no turn; spawned directly, as Git Bash would make it a paid turn. */
  async context(home: AccountHome, cwd: string, model: string, settings?: string): Promise<string> {
    try {
      return (await this.call(home, contextArgs(model, settings), cwd)).stdout
    } catch (error) {
      throw new Error(callFailure(error), { cause: error })
    }
  }

  /** A short call that may renew the folder's sign-in: through `FolderCalls`, one at a time and never killed on a timeout. */
  private call(home: AccountHome, args: string[], cwd?: string, maxBuffer?: number, timeoutMs = this.timeoutMs, priority = false) {
    const settle = this.settle && (() => this.settle!(priority))
    const env = this.envOf(home)
    const watch = async (watched: string[], launch: (extra: string[]) => Promise<void>) => {
      if (await usesOtherCredentials(home.dir, env)) return launch([])
      return watchRenewal({ dir: home.dir, key: home.key, args: watched, log: this.log, settle }, launch)
    }
    const around = async (launch: Launch) => {
      // Inside the folder's turn: the token may have become due while the listing waited for it.
      if (args[0] === 'agents') await this.renewFirst.before(home.dir, env, () => watch(RENEW_ARGS, (extra) => launch(extra, RENEW_ARGS)))
      await watch(args, launch)
    }
    return this.calls.run(home.dir, this.bin(), args, { cwd, env, timeoutMs, maxBuffer, priority, around })
  }

  async write(home: AccountHome, { cwd, prompt, model, timeoutMs, organization }: OneTurn): Promise<OneTurnAnswer> {
    const run = { cwd, env: this.envOf(home), timeoutMs }
    if (organization === undefined) return parseWriteAnswer(await runWithInput(this.bin(), writeArgs(model), prompt, run))
    const answerOf = (printed: string) => {
      const named = organizationIn(printed)
      if (named !== undefined) organization(named)
      return answerLine(printed)
    }
    return parseWriteAnswer(await runWithInput(this.bin(), writeArgs(model), prompt, { ...run, env: { ...run.env, ANTHROPIC_LOG: 'debug' }, answerOf }))
  }

  /**
   * The keep-warm ping of a session (`warmArgs`) in its own folder; loading a long transcript takes longer than a short
   * call. A fork that ended on `error_max_turns` exits with 1 and still prints its result (BTN-1507).
   */
  async warm(home: AccountHome, sessionId: string, cwd: string, prompt: string, model: string | null, extras: SessionExtras): Promise<TurnSpend> {
    const stdout = await runWithInput(this.bin(), warmArgs(sessionId, model, extras), prompt, { cwd, env: this.envOf(home), timeoutMs: WARM_TIMEOUT_MS }).catch((error: unknown) => {
      const printed = stdoutOf(error)
      if (printed === null || !printed.trimStart().startsWith('{')) throw error
      return printed
    })
    return parseWarmAnswer(stdout, model)
  }

  /** With `onLocalLink`, the CLI's own link goes to it through `openLoginBrowser` instead of opening a browser. */
  authLogin(home: AccountHome, onLocalLink?: (url: string) => void): ChildProcessWithoutNullStreams {
    const browser = onLocalLink === undefined ? null : openLoginBrowser()
    const env = browser === null ? this.envOf(home) : { ...this.envOf(home), BROWSER: browser.program }
    const child = spawn(this.bin(), ['auth', 'login', '--claudeai'], { env, windowsHide: true, stdio: 'pipe' })
    if (browser !== null && onLocalLink !== undefined) {
      const stop = browser.watch(onLocalLink)
      const done = () => {
        stop()
        browser.remove()
      }
      child.once('close', done)
      child.once('error', done)
    }
    return child
  }

  /** `claude setup-token` under a pseudo-terminal in the folder; its own link goes to `onLocalLink` as `authLogin`'s. */
  setupToken(home: AccountHome, events: TokenEvents, onLocalLink?: (url: string) => void): TokenProcess {
    const browser = onLocalLink === undefined ? null : openLoginBrowser()
    const env = browser === null ? this.envOf(home) : { ...this.envOf(home), BROWSER: browser.program }
    const file = binaryPath(this.bin(), env, home.dir) ?? this.bin()
    let child: TokenProcess
    try {
      child = runSetupToken(file, ['setup-token'], { cwd: home.dir, env }, events)
    } catch (error) {
      browser?.remove()
      throw error
    }
    if (browser !== null && onLocalLink !== undefined) {
      const stop = browser.watch(onLocalLink)
      child.once('exit', () => {
        stop()
        browser.remove()
      })
    }
    return child
  }

  async authLogout(home: AccountHome): Promise<void> {
    try {
      await run(this.bin(), ['auth', 'logout'], { env: this.envOf(home), timeout: this.timeoutMs, windowsHide: true })
    } catch (error) {
      throw fail('claude.signOutFailed', { account: home.key }, { detail: callFailure(error) }, { cause: error })
    }
  }

  async launch(home: AccountHome, task: string, cwd: string, prompt: string, model: string | null, extras: SessionExtras = {}): Promise<AgentEntry> {
    const launchedAt = Date.now()
    const printed = await this.start(home, [...sessionArgs(task, model, extras), promptArg(mentionPictures(prompt))], [], cwd, notice('claude.startFailed', { task, cwd }))
    // The printed job even for a named session: one of the same name stopped just before is within `CLOCK_SKEW_MS` too (BTN-2769).
    const job = launchedJob(printed) ?? jobOf(extras, printed)
    return this.appear(home, launchedAs(task, cwd, launchedAt, job), notice('claude.notShown', { task }))
  }

  async resume(
    home: AccountHome,
    agentId: string,
    sessionId: string,
    task: string,
    cwd: string,
    prompt: string,
    model: string | null,
    extras: SessionExtras = {},
  ): Promise<AgentEntry> {
    const resumedAt = Date.now()
    const flags = sessionArgs(task, model, extras)
    const job = await readFile(join(home.dir, 'jobs', agentId, 'state.json'), 'utf8').catch(() => undefined)
    const fit = keptResume(job, flags)
    if (fit === 'unsettled' || fit === 'other-flags') this.log(`claude: ${task}: resumes ${agentId} with the session's flags, its saved job is ${fit}`)
    const kept = fit === 'in-place'
    // Every resume, in place or a copy: which one the daemon makes is its call, and the hint costs one line.
    const packaged = (extras.mcp?.length ?? 0) + (extras.plugins?.length ?? 0) > 0
    const said = mentionPictures(prompt)
    const args = resumeArgs(sessionId, packaged ? withToolHint(said) : said, kept, task, model, extras)
    // A kept job's saved options are put on its line by the daemon itself.
    const saved = kept ? flags : []
    const printed = await this.start(home, args, saved, cwd, notice('claude.resumeFailed', { task, cwd }))
    const found = await this.appear(home, resumedAs(agentId, sessionId, task, cwd, resumedAt, jobOf(extras, printed), fit === 'unsettled'), notice('claude.resumedNotShown', { task }))
    if (found.sessionId !== sessionId) rareEvents.copy(sessionId, { ...found, task }, resumedAt,
      await new TranscriptTail(join(home.dir, 'projects'), found).exists())
    return found
  }

  /**
   * `claude stop`, then waits for the session's process to exit and kills what it left. The exit is watched by its pid,
   * `claude agents` only confirms it. The Windows process listing takes 1–2 s, so it runs alongside the stop: an orphan
   * keeps its `ParentProcessId` there, while `ps` is taken first, before orphans are reparented. A failed listing is
   * logged and, on Windows, taken again after the exit (`leftoversAfterStop`).
   */
  async stop(home: AccountHome, agentId: string, sessionId: string): Promise<void> {
    const running = (await this.listIn(home, new QueueWait(0))).find((entry) => entry.sessionId === sessionId)
    if (running === undefined || isGone(running)) return
    if (running.pid !== undefined && !(await sessionProcessAlive(running.pid, running.processStartedAt, true))) return
    const root = running.pid === undefined ? undefined : { pid: running.pid, startedAt: running.processStartedAt }
    const children = root === undefined ? Promise.resolve([]) : descendantsOf(root, this.log)
    if (process.platform !== 'win32') await children
    try {
      await run(this.bin(), ['stop', agentId], { env: this.envOf(home), timeout: this.timeoutMs, windowsHide: true })
    } catch (error) {
      throw fail('claude.stopFailed', { agent: agentId }, { detail: callFailure(error) }, { cause: error })
    }
    const wait = new QueueWait(APPEAR_TIMEOUT_MS)
    while (wait.open) {
      if (await sessionProcessAlive(running.pid, running.processStartedAt)) {
        await delay(EXIT_POLL_MS)
        continue
      }
      if (isGone((await this.listIn(home, wait)).find((entry) => entry.sessionId === sessionId))) {
        await killLeftovers(await leftoversAfterStop(children, root, sessionId, this.log))
        return
      }
      await delay(APPEAR_POLL_MS)
    }
    throw fail('claude.stillRunning', { agent: agentId })
  }

  /** `claude daemon status`: the version of the folder's daemon, `null` — none runs. */
  async daemonVersion(home: AccountHome): Promise<string | null> {
    try {
      const { stdout } = await run(this.bin(), ['daemon', 'status'], { env: this.envOf(home), timeout: this.timeoutMs, windowsHide: true })
      return daemonVersionOf(stdout)
    } catch (error) {
      const { stdout } = error as { stdout?: unknown }
      if (typeof stdout === 'string' && noDaemonIn(stdout)) return null
      throw fail('claude.daemonStatusFailed', { account: home.key }, { detail: callFailure(error) }, { cause: error })
    }
  }

  /** `prompt` typed into the live `--bg` job `agentId` by the folder's daemon (`daemonReply`, BTN-1824); `false` — the daemon did not take it. */
  async typeIn(home: AccountHome, agentId: string, prompt: string): Promise<boolean> {
    const reply = await daemonReply(home.dir, agentId, mentionPictures(prompt))
    if (!reply.ok) this.log(`sessions: the daemon of ${home.key} did not type the message into the job ${agentId}: ${reply.code}, ${reply.error}`)
    return reply.ok
  }

  async stopDaemon(home: AccountHome): Promise<void> {
    try {
      await run(this.bin(), ['daemon', 'stop', '--any'], { env: this.envOf(home), timeout: this.timeoutMs, windowsHide: true })
    } catch (error) {
      throw fail('claude.daemonStopFailed', { account: home.key }, { detail: callFailure(error) }, { cause: error })
    }
  }

  /** `args` ends with the prompt; `saved` — the flags the daemon adds to the line it spawns the session with. Its output. */
  private async start(home: AccountHome, args: string[], saved: string[], cwd: string, failure: Notice): Promise<string> {
    const env = { ...this.envOf(home) }
    const selected = this.bin()
    const binary = binaryPath(selected, env, cwd) ?? selected
    const override = env.CLAUDE_CONFIG_DIR
    const recovery = { binary, configDir: override ? (isAbsolute(override) ? override : resolve(cwd, override)) : null }
    try {
      // A launch goes around the folder's queue, its renewal through it.
      await this.renewFirst.before(home.dir, env, () => this.call(home, RENEW_ARGS, undefined, undefined, this.timeoutMs, true).catch(() => {}))
      return (await run(binary, await fittedArgs(binary, args, saved, cwd), { cwd, env, timeout: this.timeoutMs, windowsHide: true })).stdout
    } catch (error) {
      if (failure.code === 'claude.startFailed' || failure.code === 'claude.resumeFailed') {
        failure = { ...failure, params: { ...failure.params, recovery } }
      }
      throw new NoticeError({ ...failure, detail: callFailure(error) }, { cause: error })
    }
  }

  private async appear(home: AccountHome, match: (agent: AgentEntry) => boolean, failure: Notice): Promise<AgentEntry> {
    const wait = new QueueWait(APPEAR_TIMEOUT_MS)
    while (wait.open) {
      const found = (await this.listIn(home, wait)).find(match)
      if (found !== undefined) return found
      await delay(APPEAR_POLL_MS)
    }
    throw new NoticeError(failure)
  }
}

export const SESSION_MODE = 'auto'

/** What a chain session gets besides its name, model and prompt. */
export type SessionExtras = Pick<SessionStart, 'settings' | 'mcp' | 'plugins' | 'effort' | 'autoTitle'> & {
  /** A file appended to the system prompt: the project's lone `AGENTS.md` (`agentsFallback`). */
  instructions?: string
}

/**
 * `Agent.write`: `claude -p` with the prompt on stdin — one read-only turn with no one to answer it, so no tool to ask,
 * edit or run anything (the changelog, BTN-209). `--tools` takes several values, so nothing but options follows it.
 */
export function writeArgs(model: string | null): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--tools',
    'Read,Glob,Grep',
    ...(model === null ? [] : ['--model', model]),
  ]
}

type ModelUsage = { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; costUSD?: number }

/**
 * The answer of `writeArgs`' turn and its cost; throws with the CLI's own words when the turn failed. The tokens come
 * from `modelUsage`, every call of the turn by model: the top `usage` counts only the last call.
 */
export function parseWriteAnswer(stdout: string): OneTurnAnswer {
  const answer = JSON.parse(stdout) as {
    subtype?: string
    is_error?: boolean
    result?: unknown
    duration_ms?: number
    total_cost_usd?: number
    modelUsage?: Record<string, ModelUsage>
  }
  if (answer.is_error === true || typeof answer.result !== 'string') {
    throw new Error(typeof answer.result === 'string' && answer.result !== '' ? answer.result : `the turn ended with ${answer.subtype ?? 'no result'}`)
  }
  const models = Object.entries(answer.modelUsage ?? {})
  const sum = (field: keyof ModelUsage) => models.reduce((total, [, usage]) => total + (usage[field] ?? 0), 0)
  const costliest = models.reduce<[string, ModelUsage] | null>((best, each) => (best === null || (each[1].costUSD ?? 0) > (best[1].costUSD ?? 0) ? each : best), null)
  return {
    text: answer.result,
    spend: {
      model: costliest?.[0] ?? null,
      tokens: { input: sum('inputTokens'), output: sum('outputTokens'), cacheRead: sum('cacheReadInputTokens'), cacheWrite: sum('cacheCreationInputTokens') },
      cost: typeof answer.total_cost_usd === 'number' ? answer.total_cost_usd : null,
      durationMs: answer.duration_ms ?? 0,
    },
  }
}

/**
 * `--mcp-config` takes several values, so it goes first, closed by `--strict-mcp-config`: right before the prompt it
 * would swallow it. A server goes under its `gatewayName`. Under `-n` the CLI generates no `ai-title`, so a session
 * that `autoTitle`s goes without it (BTN-1772).
 */
export function sessionArgs(task: string, model: string | null, extras: SessionExtras = {}): string[] {
  const { settings, instructions } = extras
  return [
    '--bg',
    ...packageArgs(extras),
    '--permission-mode',
    SESSION_MODE,
    ...(extras.autoTitle === true ? [] : ['-n', task]),
    ...(model === null ? [] : ['--model', model]),
    ...(extras.effort === undefined ? [] : ['--effort', extras.effort]),
    ...(settings === undefined ? [] : ['--settings', settings]),
    ...(instructions === undefined ? [] : ['--append-system-prompt-file', instructions]),
  ]
}

function packageArgs({ mcp, plugins = [] }: SessionExtras): string[] {
  const servers = Object.fromEntries((mcp ?? []).map((each) => [gatewayName(each), httpEntry(each)]))
  return [
    ...(mcp === undefined ? [] : ['--mcp-config', JSON.stringify({ mcpServers: servers }), '--strict-mcp-config']),
    ...plugins.flatMap(({ dir }) => ['--plugin-dir', dir]),
  ]
}

/** A gateway server's entry, its own `timeout` lifting the CLI's 60 s cut of a call and 300 s of silence (BTN-2154). */
export function httpEntry(server: SessionMcp): { type: 'http'; url: string; timeout?: number } {
  return { type: 'http', url: server.url, ...(server.timeout !== undefined && { timeout: server.timeout }) }
}

/** The permission mode of a keep-warm fork: whatever is not allowed already is refused, with nobody asked. */
export const WARM_MODE = 'dontAsk'

/**
 * The keep-warm ping (BTN-437): a fork of the session with no transcript, for one call, with the prompt on stdin. Its
 * tools, system prompt and model must be the session's, or it misses the cache: the session's servers, plugins,
 * settings and instructions, and the model of its last answer. `--max-turns 1` does not keep a tool call from running,
 * so the mode refuses one; the hooks are off, so that the plugins' hooks take no mail and hold no stop of the fork.
 * `plan` would be safer, but it changes the prompt and the fork read nothing (CLI 2.1.310, 2026-10-26).
 */
export function warmArgs(sessionId: string, model: string | null, extras: SessionExtras = {}): string[] {
  const { settings, instructions } = extras
  return [
    '-p',
    '--resume',
    sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--output-format',
    'json',
    '--max-turns',
    '1',
    ...packageArgs(extras),
    '--permission-mode',
    WARM_MODE,
    ...(model === null ? [] : ['--model', model]),
    ...(extras.effort === undefined ? [] : ['--effort', extras.effort]),
    '--settings',
    hooksOff(settings),
    ...(instructions === undefined ? [] : ['--append-system-prompt-file', instructions]),
  ]
}

/** The chain's `--settings` JSON with every hook off: `disableAllHooks` does not change the prompt, so the cache holds. */
export function hooksOff(settings: string | undefined): string {
  return JSON.stringify({ ...(settings === undefined ? {} : (JSON.parse(settings) as object)), disableAllHooks: true })
}

/**
 * The start with its `env` in `--settings`' `env` (BTN-2077): a `--bg` session runs in its daemon, whose environment
 * froze at the daemon's start, and the SDK's copy is started with the account's; the CLI gives both the settings' `env`.
 */
export function withSettingsEnv<T extends Pick<SessionStart, 'settings' | 'env'>>(start: T): T {
  if (start.env === undefined || Object.keys(start.env).length === 0) return start
  const settings = (start.settings === undefined ? {} : JSON.parse(start.settings)) as { env?: Record<string, string> }
  return { ...start, settings: JSON.stringify({ ...settings, env: { ...settings.env, ...start.env } }) }
}

/**
 * What the ping's one call read and wrote: the top `usage` of the result. A fork's `modelUsage` and `total_cost_usd`
 * carry on from the totals its transcript saved, so they count the session's earlier turns too, and the cost is left out.
 */
export function parseWarmAnswer(stdout: string, model: string | null): TurnSpend {
  return warmSpend(JSON.parse(stdout) as WarmResult, model)
}

/** The CLI's `result` message, as `-p --output-format json` prints it and the SDK streams it. */
export interface WarmResult {
  subtype?: string
  is_error?: boolean
  result?: unknown
  errors?: string[]
  num_turns?: number
  duration_ms?: number
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
}

/**
 * A fork that answered with a tool call ends on `error_max_turns`, the mode refusing the call: its one request still read
 * and wrote what `usage` says, so it counts by it (BTN-1507). Any other error, or one with no prompt read, throws.
 */
export function warmSpend(answer: WarmResult, model: string | null): TurnSpend {
  const prompt = (answer.usage?.input_tokens ?? 0) + (answer.usage?.cache_read_input_tokens ?? 0) + (answer.usage?.cache_creation_input_tokens ?? 0)
  const answered = answer.subtype === 'error_max_turns' && prompt > 0
  if (!answered && (answer.is_error === true || answer.subtype !== 'success')) {
    const detail = [typeof answer.result === 'string' ? answer.result : '', ...(answer.errors ?? [])].filter(Boolean).join('; ')
    throw new Error(detail || `the turn ended with ${answer.subtype ?? 'no result'}`)
  }
  const usage = answer.usage ?? {}
  return {
    model,
    tokens: {
      input: usage.input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
    },
    cost: null,
    durationMs: answer.duration_ms ?? 0,
  }
}

/**
 * A background session whose job is saved keeps its own options (model, mode, name, settings): with any flag
 * `--bg --resume` starts a copy under a new session id instead of going on in it (CLI 2.1.302, reason `own-options`).
 * `kept` — the job goes on in place with the session's own flags (`keptResume`); any other passes them.
 */
export function resumeArgs(sessionId: string, prompt: string, kept: boolean, task: string, model: string | null, extras: SessionExtras = {}): string[] {
  return [...(kept ? ['--bg'] : sessionArgs(task, model, extras)), '--resume', sessionId, promptArg(prompt)]
}

/**
 * A prompt as the CLI's last argument. The process the daemon spawns for a job reads one that starts with a dash as an
 * unknown option and exits before init (CLI 2.1.302, a reply's `- "question" → answer` line), so it gets a line break first.
 */
export function promptArg(prompt: string): string {
  return prompt.startsWith('-') ? `\n${prompt}` : prompt
}

/**
 * `args` with their last, the prompt, put into files of the folder and given as short `@` mentions of them, which the CLI
 * attaches whole, when the line the daemon spawns the session with would not fit (BTN-1505, BTN-2102). Stdin is no way
 * round: `--bg` reads a prompt from it, but the daemon still puts the prompt on its own line (CLI 2.1.330, `ENAMETOOLONG … uv_spawn`).
 */
export async function fittedArgs(binary: string, args: string[], saved: string[], cwd: string, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  if (commandLineFits(binary, [...saved, ...args], platform)) return args
  const prompt = args.at(-1)!
  return [...args.slice(0, -1), promptMentions(await writePromptParts(cwd, prompt))]
}

/**
 * The job `claude --bg` printed, `backgrounded · <job id>[ · <name>]`; its id is the first 8 characters of the
 * session's (CLI 2.1.332). `null` — none.
 */
export function launchedJob(stdout: string): string | null {
  return /backgrounded\s*·\s*([\w-]+)/.exec(stdout)?.[1] ?? null
}

/** The job a session started without a name is found by (`launchedAs`); `undefined` — it has a name to be found by. */
function jobOf(extras: SessionExtras, printed: string): string | null | undefined {
  return extras.autoTitle === true ? launchedJob(printed) : undefined
}

/**
 * By the job the CLI printed, when `job` is given; `undefined` — by the session's name. `null` — a session started
 * without a name and no job printed: any job of the folder since, as the name it is listed under floats — the prompt,
 * then its title (BTN-1772).
 */
function launchedAs(task: string, cwd: string, since: number, job?: string | null): (agent: AgentEntry) => boolean {
  const own = (agent: AgentEntry) =>
    job === undefined ? agent.name === task : job === null || agent.id === job || agent.sessionId.startsWith(job)
  return (agent) => own(agent) && samePath(agent.cwd, cwd) && agent.startedAt >= since - CLOCK_SKEW_MS
}

/**
 * A `--bg --resume` session may come up as a copy under a new session id and job (CLI 2.1.296), so a new job is also
 * recognised the way a launch is. The resumed job itself is taken only under its own session id: its respawned
 * process first shows a fresh id for under a second, until it loads the session (CLI 2.1.302).
 * `unsettled` — the job is one the daemon did not settle (`keptResume`): it stays listed unfinished with no process
 * while the daemon resumes it as a copy, so under its own id it counts only with a process started since (EKR-196).
 */
export function resumedAs(
  agentId: string,
  sessionId: string,
  task: string,
  cwd: string,
  since: number,
  job?: string | null,
  unsettled = false,
): (agent: AgentEntry) => boolean {
  const launched = launchedAs(task, cwd, since, job)
  const own = (agent: AgentEntry) =>
    agent.sessionId === sessionId && (!unsettled || (agent.pid !== undefined && (agent.processStartedAt ?? 0) >= since - CLOCK_SKEW_MS))
  return (agent) => !isOver(agent) && (own(agent) || (agent.id !== agentId && launched(agent)))
}

function isOver(agent: AgentEntry): boolean {
  return agent.state === 'stopped' || agent.state === 'done' || agent.state === 'failed'
}

/** `failed` and `stopped` do not mean the process exited: a session that failed at start keeps running, and so does one stopped through a daemon that `claude stop` could not reach. */
function isGone(agent: AgentEntry | undefined): boolean {
  return agent === undefined || agent.abandoned === true || (isOver(agent) && agent.pid === undefined)
}

/**
 * The jobs the folder's daemon holds, by the workers of `daemon/roster.json`, keyed by job id. A daemon that retires
 * its last job and exits leaves the file with no workers, while the job's `state.json` may stay `blocked` (BTN-648).
 * None when the file is gone or its supervisor no longer runs; `undefined` when it cannot be read.
 */
async function daemonJobs(home: AccountHome): Promise<ReadonlySet<string> | undefined> {
  let raw: string
  try {
    raw = await readFile(join(home.dir, 'daemon', 'roster.json'), 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? new Set() : undefined
  }
  let roster: unknown
  try {
    roster = JSON.parse(raw)
  } catch {
    return undefined
  }
  const { supervisorPid, updatedAt, workers } = (roster ?? {}) as Record<string, unknown>
  if (typeof supervisorPid !== 'number' || typeof updatedAt !== 'number' || typeof workers !== 'object' || workers === null) return undefined
  return (await sessionProcessAlive(supervisorPid, updatedAt)) ? new Set(Object.keys(workers)) : new Set()
}

export async function liveRecords(home: AccountHome): Promise<SessionRecord[]> {
  const dir = join(home.dir, 'sessions')
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const texts = await Promise.all(
    names.filter((name) => /^\d+\.json$/.test(name)).map((name) => readFile(join(dir, name), 'utf8').catch(() => '')),
  )
  const records = texts.map(parseSessionRecord).filter((record): record is SessionRecord => record !== undefined)
  const alive = await Promise.all(records.map((record) => sessionProcessAlive(record.pid, record.startedAt)))
  return records.filter((_, index) => alive[index])
}

/**
 * What only the job file of a session tells. A blocked session without a live `sessions/<pid>.json` has not begun
 * its first turn: it hangs on a startup dialog, and `claude agents` shows it only as `blocked`, like one with a question.
 * A live session that waits has its open `AskUserQuestion` there and not yet in the transcript, and every live one
 * the model it was started with. An unfinished job with no live record that the daemon does not hold is abandoned:
 * a starting one is already a worker of the daemon.
 */
async function withJobFiles(home: AccountHome, agents: AgentEntry[]): Promise<AgentEntry[]> {
  const processless = (agent: AgentEntry) => agent.pid === undefined && !isOver(agent)
  const held = agents.some(processless) ? await daemonJobs(home) : undefined
  return Promise.all(
    agents.map(async (agent) => {
      const { id } = agent
      if (id !== undefined && processless(agent) && held?.has(id) === false) return { ...agent, abandoned: true }
      const dialog = agent.state === 'blocked' && agent.pid === undefined
      if (id === undefined || !(dialog || agent.pid !== undefined)) return agent
      const job = await readFile(join(home.dir, 'jobs', id, 'state.json'), 'utf8').catch(() => undefined)
      if (dialog) {
        const needs = blockedOn(job)
        return needs === null ? agent : { ...agent, startupDialog: needs }
      }
      const model = launchedModel(job)
      const settings = launchedSettings(job)
      const ask = agent.status === 'waiting' ? blockedAsk(job, id) : null
      let backgroundBlock: AgentEntry['backgroundBlock']
      if (agent.status === 'shell' && agent.state === 'blocked' && job !== undefined) {
        try {
          const end = JSON.parse(job) as Record<string, unknown>
          if (end.state === 'blocked') backgroundBlock = {
            event: JSON.stringify([id, end.updatedAt, end.detail]),
            detail: typeof end.detail === 'string' ? end.detail : null,
          }
        } catch { /* An unreadable job is not evidence of a blocked command. */ }
      }
      return { ...agent, ...(model !== null && { model }), ...(settings !== null && { settings }), ...(ask !== null && { ask }),
        ...(backgroundBlock === undefined ? {} : { backgroundBlock }) }
    }),
  )
}

/** `execFailure`, and a wait the folder's queue gave up as a timeout. */
export function callFailure(error: unknown): string {
  return error instanceof CallTimeout ? 'timed out' : execFailure(error)
}
