import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { descendantProcesses, killLeftovers, type ProcessRef } from '../claude/tree.js'
import { processStartedAt } from '../codex/process.js'
import { isLive, type AgentEntry } from './agents.js'
import { windowsTable } from './windows-table.js'

const run = promisify(execFile)
const LIST_TIMEOUT_MS = 15_000
/** A listing takes seconds on Windows, time enough for a script to start its next step before it is killed. */
const LOOKS = 3

/**
 * Even Keel's own mark of a turn process of OpenCode and Copilot, whose CLIs put no session id into what they run
 * (BTN-1389): `taskMark` of the task, since OpenCode's session id is not known when its first turn starts.
 */
export const TASK_MARK = 'EVEN_KEEL_TASK'

/**
 * The variables an agent CLI puts into the environment of every command it runs, holding the session's id as the
 * launch log keeps it: Claude's session id (seen live, CLI 2.1.329) and Codex's thread id (found in its binary); and
 * Even Keel's `TASK_MARK`.
 */
export const SESSION_MARKS = ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', TASK_MARK]

/** A task's mark: a task key is not unique between projects, so the project's GUID goes with it. Session ids hold no `/`. */
export function taskMark(project: string, task: string): string {
  return `${project}/${task}`
}

/** A turn's environment with the start's task mark, or without any inherited one when the start has none. */
export function markedEnv(env: NodeJS.ProcessEnv, mark: string | undefined): NodeJS.ProcessEnv {
  const { [TASK_MARK]: _inherited, ...rest } = env
  return mark === undefined ? rest : { ...rest, [TASK_MARK]: mark }
}

/** A turn process's environment: `markedEnv` with the start's own variables on top (`SessionStart.env`, BTN-2077). */
export function turnEnv(env: NodeJS.ProcessEnv, start: { mark?: string; env?: Record<string, string> }): NodeJS.ProcessEnv {
  return { ...markedEnv(env, start.mark), ...start.env }
}

/**
 * A process with its environment as `NAME=value` lines; `env` absent — it could not be read. `startedAt` only where the
 * listing gives it (Windows, whose `env` holds the marks alone).
 */
export interface ProcessEnv {
  pid: number
  ppid: number
  startedAt?: number
  command: string
  env?: string[]
}

export type ProcessScan = () => Promise<ProcessEnv[]>

export interface Orphan {
  pid: number
  command: string
  session: string
  startedAt?: number
}

/** The session of `ids` a process's environment names. */
export function markOf(env: string[], ids: ReadonlySet<string>): string | undefined {
  for (const line of env) {
    const at = line.indexOf('=')
    if (at > 0 && SESSION_MARKS.includes(line.slice(0, at)) && ids.has(line.slice(at + 1))) return line.slice(at + 1)
  }
  return undefined
}

/**
 * The processes marked with one of `ids` and every process under them, parents first: Chrome clears the environment of
 * what it starts, so its processes are found by a marked parent. `self` and the processes above it are never taken, nor
 * is a session of `live` with what is above and under it: a daemon that a command of a gone session started carries
 * that session's mark, and so does all it runs.
 */
export function orphansIn(table: ProcessEnv[], ids: ReadonlySet<string>, self = process.pid, live: Iterable<number> = []): Orphan[] {
  return treesIn(table, ({ env }) => (env === undefined ? undefined : markOf(env, ids)), self, live)
}

/** What the tree of a process is read from. */
export type ProcessRow = Pick<ProcessEnv, 'pid' | 'ppid' | 'startedAt' | 'command'>

/** `orphansIn` for any way to pick: what `pick` names goes with all under it, each with what was named. */
export function treesIn<T extends ProcessRow>(table: T[], pick: (row: T) => string | undefined, self = process.pid, live: Iterable<number> = []): Orphan[] {
  const byPid = new Map(table.map((each) => [each.pid, each]))
  const rows = table.map(({ pid, ppid, startedAt }): [number, number, number?] => (startedAt === undefined ? [pid, ppid] : [pid, ppid, startedAt]))
  const under = (pid: number) => descendantProcesses(rows, { pid }).map((each) => each.pid)
  const spared = new Set<number>()
  const spareUp = (from: number) => {
    const seen = new Set<number>()
    for (let pid: number | undefined = from; pid !== undefined && pid > 0 && !seen.has(pid); pid = byPid.get(pid)?.ppid) seen.add(pid)
    for (const pid of seen) spared.add(pid)
  }
  spareUp(self)
  for (const pid of live) {
    spareUp(pid)
    for (const child of under(pid)) spared.add(child)
  }
  const found = new Map<number, Orphan>()
  const take = (pid: number, session: string) => {
    if (spared.has(pid) || found.has(pid)) return
    const { command = '?', startedAt } = byPid.get(pid) ?? {}
    found.set(pid, { pid, command, session, ...(startedAt === undefined ? {} : { startedAt }) })
  }
  for (const row of table) {
    const session = spared.has(row.pid) || found.has(row.pid) ? undefined : pick(row)
    if (session === undefined) continue
    take(row.pid, session)
    for (const child of under(row.pid)) take(child, session)
  }
  return parentsFirst([...found.values()], byPid)
}

/** The order of the kill: a script whose child ends before it goes on to its next step (BTN-2471). */
function parentsFirst(found: Orphan[], byPid: ReadonlyMap<number, ProcessRow>): Orphan[] {
  const pids = new Set(found.map(({ pid }) => pid))
  const depth = (pid: number) => {
    const seen = new Set([pid])
    for (let up = byPid.get(pid)?.ppid; up !== undefined && pids.has(up) && !seen.has(up); up = byPid.get(up)?.ppid) seen.add(up)
    return seen.size
  }
  return found.map((each) => ({ each, depth: depth(each.pid) })).sort((a, b) => a.depth - b.depth).map(({ each }) => each)
}

/**
 * The processes of the live sessions but `gone`, for `orphansIn` to spare. Only the ones Even Keel can stop: a one-off
 * `claude -p` that a gone session's command started is its leftover, not a session of its own.
 */
export function livePids(agents: readonly AgentEntry[], gone: Iterable<string>): number[] {
  const ended = new Set(gone)
  return agents.flatMap((agent) => (isLive(agent) && agent.id !== undefined && agent.pid !== undefined && !ended.has(agent.sessionId) ? [agent.pid] : []))
}

/** The parent and the name from `/proc/<pid>/stat`, whose name is in parentheses and may hold either. */
export function parseLinuxStat(stat: string): { ppid: number; command: string } | undefined {
  const open = stat.indexOf('(')
  const close = stat.lastIndexOf(')')
  const ppid = Number(stat.slice(close + 2).split(/\s+/)[1])
  if (open < 0 || close < open || !Number.isSafeInteger(ppid)) return undefined
  return { ppid, command: stat.slice(open + 1, close) }
}

/** `ps -E` lines: the command, then the environment, all space-separated; the session ids hold no spaces. */
export function parseDarwinTable(text: string): ProcessEnv[] {
  const table: ProcessEnv[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)(.*)$/.exec(line)
    if (match === null) continue
    const env = match[4]!.split(/\s+/).filter((word) => /^[A-Za-z_]\w*=/.test(word))
    table.push({ pid: Number(match[1]), ppid: Number(match[2]), command: basename(match[3]!), env })
  }
  return table
}

async function linuxTable(): Promise<ProcessEnv[]> {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const rows = await Promise.all(
    pids.map(async (name): Promise<ProcessEnv | undefined> => {
      const stat = parseLinuxStat(await readFile(`/proc/${name}/stat`, 'utf8').catch(() => ''))
      if (stat === undefined) return undefined
      // Another user's environment is unreadable, and a process may be gone by now.
      const env = await readFile(`/proc/${name}/environ`, 'utf8').then((text) => text.split('\0'), () => undefined)
      return { pid: Number(name), ...stat, ...(env === undefined ? {} : { env }) }
    }),
  )
  return rows.filter((row) => row !== undefined)
}

async function darwinTable(): Promise<ProcessEnv[]> {
  const { stdout } = await run('ps', ['-E', '-A', '-ww', '-o', 'pid=,ppid=,command='], { timeout: LIST_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
  return parseDarwinTable(stdout)
}

function systemScan(): ProcessScan | undefined {
  if (process.platform === 'win32') return () => windowsTable(SESSION_MARKS)
  return process.platform === 'linux' ? linuxTable : process.platform === 'darwin' ? darwinTable : undefined
}

export interface OrphanOptions {
  scan?: ProcessScan | undefined
  kill?: (processes: ProcessRef[]) => Promise<void>
  startedAt?: (pid: number) => Promise<number | undefined>
  log?: (line: string) => void
  now?: () => number
  /** Processes of live sessions, see `orphansIn`. */
  live?: Iterable<number>
  /** What the log lines begin with; none — the cleanup of the task. */
  by?: string
}

/**
 * Kills the live processes of the given sessions of a task (BTN-1268): those the stop's tree listing misses, because
 * the session had died before the cleanup and its children went to init, or they detached themselves (`setsid`,
 * `nohup`, a double fork, a script of Git Bash). It looks again after a kill, for what a script started meanwhile. Only
 * the ids the cleanup gives are looked for, so a hand session, a live one and the package gateway are never touched.
 */
export async function killOrphans(ids: Iterable<string>, task: string, options: OrphanOptions = {}): Promise<void> {
  const { scan = systemScan(), kill = killLeftovers, startedAt = processStartedAt, log = console.log, now = Date.now, live = [], by = `cleanup: ${task}` } = options
  const wanted = new Set(ids)
  if (wanted.size === 0 || scan === undefined) return
  await killFound(async () => orphansIn(await scan(), wanted, process.pid, live), {
    kill,
    startedAt,
    log,
    now,
    failed: (reason) => `${by}: looking for its sessions' orphaned processes failed: ${reason}`,
    killed: ({ pid, command, session }) => `${by}: killed the orphaned process ${pid} (${command}) of the ${session.includes('/') ? 'task mark' : 'session'} ${session}`,
  })
}

interface KillFound {
  kill: (processes: ProcessRef[]) => Promise<void>
  startedAt: (pid: number) => Promise<number | undefined>
  log: (line: string) => void
  now: () => number
  /** The log line of a listing that failed. */
  failed: (reason: string) => string
  /** The log line of a killed process; how long it lived goes after it. */
  killed: (each: Orphan) => string
}

/** Kills what `find` names, and looks again for what a script started meanwhile. */
export async function killFound(find: () => Promise<Orphan[]>, { kill, startedAt, log, now, failed, killed }: KillFound): Promise<void> {
  const done = new Set<number>()
  for (let look = 1; look <= LOOKS; look++) {
    let found: Orphan[]
    try {
      found = (await find()).filter(({ pid }) => !done.has(pid))
    } catch (error) {
      log(failed(error instanceof Error ? error.message : String(error)))
      return
    }
    if (found.length === 0) return
    const starts = await Promise.all(found.map((each) => each.startedAt ?? startedAt(each.pid)))
    await kill(found.map(({ pid }, index) => ({ pid, ...(starts[index] === undefined ? {} : { startedAt: starts[index] }) })))
    found.forEach((each, index) => {
      done.add(each.pid)
      const start = starts[index]
      log(`${killed(each)}${start === undefined ? '' : `, alive ${Math.round((now() - start) / 60_000)} min`}`)
    })
  }
}

/**
 * What the session `sessionId` left running once it is stopped, on Windows (BTN-2457). Git Bash starts a script, `npm`
 * among them, through a process that exits at once, so the script and all under it have no way up to the session and
 * the stop's own tree listing misses them. Elsewhere that listing sees such a script, and the cleanup after Done takes
 * the rest.
 */
export async function killStopped(sessionId: string, live: Iterable<number>, options: OrphanOptions = {}): Promise<void> {
  if (process.platform !== 'win32') return
  await killOrphans([sessionId], sessionId, { live, by: `sessions: ${sessionId}`, ...options })
}
