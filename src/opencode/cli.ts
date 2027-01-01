import { execFile, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { appendFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AccountStatus } from '../account/model.js'
import type { OneTurn, OneTurnAnswer, SessionStart } from '../agent/contract.js'
import { npmCliBinary, thisMachine, type BinaryMachine, type NpmCli } from '../agent/npm-global.js'
import { runToFile } from '../agent/output-file.js'
import { turnStartedAt } from '../codex/process.js'
import { listedEntry, outputTail, type CodexSession, type TurnRegistry } from '../codex/turns.js'
import { fail } from '../notice/notice.js'
import { binaryPath } from '../paths.js'
import type { AgentEntry } from '../sessions/agents.js'
import { hungEntry } from '../sessions/silence.js'
import { sessionStamp } from './db.js'
import type { TurnError } from './errors-v2.js'
import { OpenCodeLog } from './log.js'
import { copyBeforeRun } from './move.js'
import { OPENCODE } from './name.js'
import { parseModels, STREAM_ERROR_EVENT, stuck, turnEnded, turnError } from './output.js'
import { OPENCODE_PACKAGE, platformPrefix } from './release.js'
import { OpenCodeSignIn } from './sign-in.js'
import { STANDALONE } from './turn-config.js'
import { OpenCodeTurns } from './turns.js'
import { MajorVersions } from './version.js'

export { hungEntry, TURN_HANG_MS } from '../sessions/silence.js'
export { parseModels, parseWriteAnswer, sessionOf, silentTurnDetail, stepStarted, turnEnded, turnError } from './output.js'
export { LOGIN_METHODS } from './sign-in.js'
export { projectServers, sessionConfig, skillDirs, turnArgs, writeArgs, writeConfig } from './turn-config.js'

const run = promisify(execFile)

export const LOG_SILENCE_MS = 30_000

/**
 * Chain sessions run without a human: OpenCode's tools are allowed by default and an `ask` is rejected on its own in
 * `run`, so the session never hangs on one. A rejected `ask` ends the turn unless `CONTINUE_ON_DENY` is set, which
 * every config of Even Keel's turns carries. A merge into the main checkout from a worktree is `external_directory`,
 * which is allowed for chain sessions (`sessionConfig`).
 */
export const SESSION_MODE = 'default'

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

export class OpenCodeCli {
  private readonly logs = new OpenCodeLog()
  private readonly turns: OpenCodeTurns
  private readonly signIn: OpenCodeSignIn
  private holds = 0
  /** Calls of `counted` under way. */
  private calls = 0

  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly registry: TurnRegistry,
    /** Who the GitHub user of a `github-copilot` sign-in is (EKR-171); none — the status names no account. */
    github?: GithubUsers,
    /** The major version of the binary turns run on, read once a build. */
    private readonly major: Pick<MajorVersions, 'of' | 'now'> = new MajorVersions(
      (binary, env) => this.version(env, binary),
      (binary, env) => execFileSync(binary, ['--version'], { env, timeout: this.timeoutMs, windowsHide: true, encoding: 'utf8' }),
    ),
    /** The copy of 1.x its sessions finish on (`PreviousCopy`). */
    previous: () => string | undefined = () => undefined,
  ) {
    const majorOf = (home: AccountHome, cwd: string) => this.majorOf(home, cwd)
    this.turns = new OpenCodeTurns(bin, timeoutMs, envOf, registry, majorOf, previous)
    this.signIn = new OpenCodeSignIn(bin, timeoutMs, envOf, github, major, majorOf, () => this.refuseHeld())
  }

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
      if (await this.turns.live(session) && !stuck(await outputTail(session.out))) return true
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
    return this.counted(() => this.turns.launch(home, start))
  }

  resume(home: AccountHome, sessionId: string, start: SessionStart): Promise<string> {
    return this.counted(() => this.turns.resume(home, sessionId, start))
  }

  write(home: AccountHome, turn: OneTurn): Promise<OneTurnAnswer> {
    return this.counted(() => this.turns.write(home, turn))
  }

  async stop(sessionId: string): Promise<void> {
    const session = await this.registry.get(sessionId)
    if (session === undefined || session.stopped === true) return
    await this.turns.end(session)
    this.registry.save({ ...session, stopped: true })
  }

  async sessions(home: AccountHome): Promise<AgentEntry[]> {
    const sessions = await this.registry.list(home.key)
    return Promise.all(
      sessions.map(async (session) => {
        const entry = await listedEntry(session, (each) => this.turns.live(each), (tail) => turnEnded(tail) || stuck(tail), OPENCODE)
        const live = entry.pid !== undefined
        if (live && stuck(await outputTail(session.out))) return { ...entry, status: 'idle' }
        const changed = live ? await lastChange(home, session) : undefined
        if (changed !== undefined && Date.now() - changed >= LOG_SILENCE_MS) {
          const error = await this.logs.error(join(home.dir, 'data', 'opencode', 'log', 'opencode.log'), session.sessionId, Math.max(changed, turnStartedAt(session.out) ?? 0))
          // Recheck after the log read: another event or a changed row means the turn is no longer silent.
          if (error !== undefined && await lastChange(home, session) === changed && await this.turns.live(session)) {
            await appendFile(session.out, `\n${JSON.stringify({ type: STREAM_ERROR_EVENT, sessionID: session.sessionId, timestamp: error.at, error: { ...error.error, evenKeelStreamError: true } })}\n`)
            return { ...entry, status: 'idle' }
          }
        }
        return changed === undefined ? entry : hungEntry(entry, changed, Date.now())
      }),
    )
  }

  /**
   * `opencode models` in the account's folders: only the providers it is signed in to. Through a file, since the command
   * writes line by line and ends in `process.exit()`: a pipe not read in time gave 86 models of 364.
   */
  async models(home: AccountHome): Promise<string[]> {
    // An empty list says nothing about the account, and its caller asks again.
    if (this.holds > 0) return []
    const major = await this.majorOf(home, home.dir)
    await copyBeforeRun(home, major)
    // OpenCode 2 reads the config of the folder it runs in: the service's own is not the account's.
    const cwd = major >= 2 ? { cwd: home.dir } : {}
    return parseModels(await runToFile(this.bin(), ['models', ...(major >= 2 ? [STANDALONE] : [])], { env: this.envOf(home), timeoutMs: this.timeoutMs, ...cwd }))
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

  authStatus(home: AccountHome): Promise<AccountStatus> {
    return this.signIn.authStatus(home)
  }

  login(home: AccountHome, method: string | undefined): ChildProcessWithoutNullStreams {
    return this.signIn.login(home, method)
  }

  logout(home: AccountHome): Promise<void> {
    return this.signIn.logout(home)
  }

  undoLogin(home: AccountHome): Promise<boolean> {
    return this.signIn.undoLogin(home)
  }

  replaceKey(home: AccountHome, key: string): Promise<boolean> {
    return this.signIn.replaceKey(home, key)
  }

  private majorOf(home: AccountHome, cwd: string): Promise<number> {
    const env = this.envOf(home)
    return this.major.of(binaryPath(this.bin(), env, cwd) ?? this.bin(), env)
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
