/** The turns of a session: a launch, a resume and a one-off write, each a process of its own, and its end. */
import { execFile, spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { AccountHome } from '../account/homes.js'
import type { OneTurn, OneTurnAnswer, SessionStart } from '../agent/contract.js'
import { runWithInput } from '../agent/oneturn.js'
import { yieldMemory } from '../agent/oom.js'
import { isAlive, killTree, stopTree } from '../agent/process.js'
import { polledProcessStartedAt, processBelongsToTurn, processStartedAt, turnStartedAt } from '../codex/process.js'
import { outputTail, type CodexSession, type TurnRegistry } from '../codex/turns.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import { binaryPath, samePath } from '../paths.js'
import { turnEnv } from '../sessions/orphans.js'
import { plainRules } from '../tools/ruleDelivery.js'
import { sessionList, sessionRows } from './db.js'
import { keepOwnInstructions } from './home.js'
import { clearDeadLocks } from './locks.js'
import { copyBeforeRun } from './move.js'
import { parseWriteAnswer, sessionOf, silentTurnDetail, stepStarted, turnEnded } from './output.js'
import { missingPlugins, ownPlugin, pluginFiles, pluginFolders } from './plugins.js'
import { rulesAbove } from './rules-v2.js'
import { foldSession } from './transcript.js'
import { projectServers, sessionConfig, skillDirs, STANDALONE, turnArgs, writeArgs, writeConfig } from './turn-config.js'
import { BackgroundWaits, waitsForJobs } from './waits.js'
import { readCatalogue, sessionWindow, type SessionWindow } from './window.js'

const run = promisify(execFile)

/**
 * Before its session exists a turn may only be installing the plugins' dependencies, silent on one busy core: 127–136 s
 * on a slow machine whose npm cache lacks them, on a new machine or after a CLI upgrade (1.19.6, BTN-2872).
 */
const APPEAR_TIMEOUT_MS = 300_000
/**
 * A resume names its session, so it waits for no event: only this long for an early exit's diagnostic. OpenCode
 * retries a limit that is still on in silence (BTN-1678).
 */
const RESUME_GRACE_MS = 5_000
const POLL_MS = 500
const STOP_TIMEOUT_MS = 30_000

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

/**
 * A turn whose process exited at once on "database is locked": another OpenCode process of the folder held
 * `opencode.db` while it opened it (EKR-160). It wrote no event and left no session row, else the turn would have
 * been taken, so starting it again once delivers the prompt once.
 */
class LockedStart extends NoticeError {}

const DATABASE_LOCKED = /database is locked/i
const LOCKED_RETRY_MS = 2_000

/** The session a turn's arguments resume (`turnArgs`' `-s`), `undefined` for a new one. */
function resumedId(args: string[]): string | undefined {
  const at = args.indexOf('-s')
  return at < 0 ? undefined : args[at + 1]
}

export class OpenCodeTurns {
  private readonly waits = new BackgroundWaits()

  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly registry: TurnRegistry,
    private readonly majorOf: (home: AccountHome, cwd: string) => Promise<number>,
    /** The copy of 1.x its sessions finish on (`PreviousCopy`). */
    private readonly previous: () => string | undefined,
  ) {}

  async launch(home: AccountHome, start: SessionStart): Promise<string> {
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
  async resume(home: AccountHome, sessionId: string, start: SessionStart): Promise<string> {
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
    await this.end(session)
    const failure = notice('opencode.resumeFailed', { task: name, cwd })
    const on = await this.turnBinary(home, cwd, failure, session.major ?? 1)
    const turn = await this.turn(home, start, on, (major) => turnArgs(start, sessionId, { major, ran: model }), cwd, failure, window)
    if (turn.session !== sessionId) throw fail('opencode.otherSession', { task: name, asked: sessionId, got: turn.session })
    const { stopped: _, ...kept } = session
    this.registry.save({ ...kept, account: home.key, pid: turn.pid, out: turn.out, major: on.major })
    return sessionId
  }

  /** `writeArgs`' turn; its session leaves the account's database however it ends, so no transcript counts it as a chain session's. */
  async write(home: AccountHome, { cwd, prompt, model, timeoutMs }: OneTurn): Promise<OneTurnAnswer> {
    keepOwnInstructions(home.dir)
    clearDeadLocks(home.dir)
    const major = await this.majorOf(home, cwd)
    await copyBeforeRun(home, major)
    const env = { ...this.envOf(home), PWD: cwd, OPENCODE_CONFIG_CONTENT: writeConfig(projectServers(cwd), major) }
    const started = Date.now()
    // A run that fails gives back no stdout, but `answerOf` sees it however the run ended.
    let printed = ''
    const answerOf = (stdout: string) => (printed = stdout)
    try {
      const stdout = await runWithInput(this.bin(), writeArgs(model, major), prompt, { cwd, env, timeoutMs, answerOf })
      return parseWriteAnswer(stdout, model, Date.now() - started)
    } finally {
      const session = sessionOf(printed)
      if (session !== undefined) {
        const standalone = major >= 2 ? [STANDALONE] : []
        await run(this.bin(), ['session', 'delete', session, ...standalone], { cwd, env, timeout: this.timeoutMs, windowsHide: true }).catch(() => {})
      }
    }
  }

  async live(session: CodexSession): Promise<boolean> {
    if (!isAlive(session.pid)) return false
    const tail = await outputTail(session.out)
    if (turnEnded(tail) && turnEnded(tail, await this.waits.has(session.out))) return false
    return processBelongsToTurn(await polledProcessStartedAt(session.pid), turnStartedAt(session.out), APPEAR_TIMEOUT_MS)
  }

  /** Stops the session's turn if one is still live; the process of another owner of the `pid` is left alone. */
  async end(session: CodexSession): Promise<void> {
    if (!(await this.live(session))) return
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
    await copyBeforeRun(home, major)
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
