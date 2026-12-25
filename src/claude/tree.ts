import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { signal, signalable } from '../agent/process.js'
import { polledProcessStartedAt, processBelongsToTurn, processStartedAt } from '../codex/process.js'

const run = promisify(execFile)
const LIST_TIMEOUT_MS = 15_000

export interface ProcessRef {
  pid: number
  startedAt?: number
}

type ProcessRow = [pid: number, ppid: number, startedAt?: number]

/** `pid ppid [creation time in ms]` lines; inaccessible creation times stay unknown. */
export function parseProcessTable(text: string): ProcessRow[] {
  const table: ProcessRow[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)(?:\s+(\d+))?\s*$/.exec(line)
    if (match !== null) table.push(match[3] === undefined ? [Number(match[1]), Number(match[2])] : [Number(match[1]), Number(match[2]), Number(match[3])])
  }
  return table
}

/** Every process under `root`, parents before their children. */
export function descendants(table: [number, number][], root: number): number[] {
  return descendantProcesses(table, { pid: root }).map(({ pid }) => pid)
}

/** Windows retains old parent pids: a child older than its current parent belongs to an earlier tree. */
export function descendantProcesses(table: ProcessRow[], root: ProcessRef): ProcessRef[] {
  const rootTime = table.find(([pid]) => pid === root.pid)?.[2]
  if (!processBelongsToTurn(rootTime, root.startedAt, 0)) return []
  const parentRoot = { pid: root.pid, startedAt: rootTime ?? root.startedAt }
  const found: ProcessRef[] = []
  const seen = new Set([root.pid])
  for (let index = -1; index < found.length; index++) {
    const parent = index < 0 ? parentRoot : found[index]!
    for (const [pid, ppid, startedAt] of table) {
      if (ppid !== parent.pid || seen.has(pid)) continue
      if (startedAt !== undefined && parent.startedAt !== undefined && startedAt < parent.startedAt) continue
      seen.add(pid)
      found.push({ pid, ...(startedAt === undefined ? {} : { startedAt }) })
    }
  }
  return found
}

export type ProcessListing = (root: ProcessRef) => Promise<ProcessRow[]>

/** The process table, with creation times of every process on Windows and of the root's tree elsewhere. */
async function processTable(root: ProcessRef): Promise<ProcessRow[]> {
  const { stdout } =
    process.platform === 'win32'
      ? await run(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process | ForEach-Object { $start = ''; try { $start = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {}; '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $start }"],
          { timeout: LIST_TIMEOUT_MS, windowsHide: true },
        )
      : await run('ps', ['-A', '-o', 'pid=', '-o', 'ppid='], { timeout: LIST_TIMEOUT_MS })
  const table = parseProcessTable(stdout)
  if (process.platform !== 'win32') {
    const candidates = new Set([root.pid, ...descendants(table.map(([pid, ppid]) => [pid, ppid]), root.pid)])
    await Promise.all(table.filter(([pid]) => candidates.has(pid)).map(async (row) => { row[2] = await processStartedAt(row[0]) }))
  }
  return table
}

/**
 * The processes a session started; `null` — the listing failed, which is logged. On Linux and macOS it is taken while
 * the session lives: once it is gone, its orphans are reparented and no longer lead back to it. Windows keeps an
 * orphan's `ParentProcessId`, so there it may finish later, and a failed one may be taken again (`leftoversAfterStop`).
 * A root that is not `signalable` started nothing: under init is every process of the machine.
 */
export async function descendantsOf(root: ProcessRef, log: (line: string) => void, list: ProcessListing = processTable): Promise<ProcessRef[] | null> {
  if (!signalable(root.pid)) return []
  const started = Date.now()
  try {
    return descendantProcesses(await list(root), root)
  } catch (error) {
    log(`sessions: listing the processes under pid ${root.pid} ${listFailure(error, Date.now() - started)}`)
    return null
  }
}

export function listFailure(error: unknown, ms: number): string {
  const { killed, code, stderr } = (typeof error === 'object' && error !== null ? error : {}) as { killed?: boolean; code?: unknown; stderr?: unknown }
  if (killed === true) return `timed out after ${ms} ms (limit ${LIST_TIMEOUT_MS} ms)`
  const printed = typeof stderr === 'string' ? stderr.trim() : ''
  const reason = typeof code === 'number' ? [`exit code ${code}`, printed].filter(Boolean).join(' / ') : error instanceof Error ? error.message : String(error)
  return `failed after ${ms} ms: ${reason}`
}

/**
 * What `killLeftovers` gets once the session's process has exited: the listing taken alongside the stop, or, when it
 * failed (under load `Get-CimInstance` may outrun its limit), a second one on Windows, where orphans still name their
 * dead parent and the creation-time filter keeps a reused pid's processes out. Elsewhere the orphans are reparented by
 * then, so the failure is only logged. The stop itself goes on either way.
 */
export async function leftoversAfterStop(
  first: Promise<ProcessRef[] | null>,
  root: ProcessRef | undefined,
  sessionId: string,
  log: (line: string) => void,
  again = process.platform === 'win32',
  list: ProcessListing = processTable,
): Promise<ProcessRef[]> {
  const found = await first
  if (found !== null) return found
  const second = root !== undefined && again ? await descendantsOf(root, log, list) : null
  if (second !== null) return second
  log(`sessions: ${sessionId} stopped, but its process tree could not be listed: background commands it started may still run and hold its folder`)
  return []
}

/**
 * Kills what is left of a stopped session's processes. `claude stop` ends the session's own process but leaves the
 * background commands it started running (CLI 2.1.302 on Windows: the `bash.exe` of a `run_in_background` command
 * outlives it), and they keep the worktree busy. Each saved process is checked again, and only it is killed: an
 * unchecked descendant of a reused pid must never go with it. They go in the given order, parents first: a script
 * whose child ends before it goes on to its next step (BTN-2471).
 */
export async function killLeftovers(processes: ProcessRef[], log: (line: string) => void = console.log): Promise<void> {
  const alive = processes.filter(({ pid }) => signalable(pid) && isAlive(pid))
  if (alive.length === 0) return
  if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', killScript(alive)], { timeout: LIST_TIMEOUT_MS, windowsHide: true })
      .catch((error: unknown) => log(`sessions: ending the processes left behind failed: ${error instanceof Error ? error.message : String(error)}`))
    return
  }
  const same = await Promise.all(alive.map(async (saved) => sameProcess(saved, await processStartedAt(saved.pid))))
  alive.forEach(({ pid }, index) => {
    if (!same[index]) return
    try {
      signal(pid, 'SIGTERM')
    } catch {
      // already gone
    }
  })
}

/** One PowerShell for all: a start and a `taskkill` a process take half a second each, and end in no known order. */
export function killScript(processes: readonly ProcessRef[]): string {
  const list = processes.map(({ pid, startedAt }) => `'${pid} ${startedAt ?? ''}'`).join(',')
  return `foreach ($each in ${list}) {
  $id, $saved = $each -split ' '
  try {
    $process = Get-Process -Id $id -ErrorAction Stop
    $start = ''; try { $start = ([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds() } catch {}
    if ($saved -eq '' -or $start -eq '' -or $saved -eq [string]$start) { $process.Kill() }
  } catch {}
}
exit 0`
}

export function sameProcess(saved: ProcessRef, currentStart: number | undefined): boolean {
  return saved.startedAt === undefined || currentStart === undefined || saved.startedAt === currentStart
}

export async function sessionProcessAlive(pid: number | undefined, recordedAt: number | undefined, fresh = false): Promise<boolean> {
  if (pid === undefined || !isAlive(pid)) return false
  const startedAt = await (fresh ? processStartedAt(pid) : polledProcessStartedAt(pid))
  return processBelongsToTurn(startedAt, recordedAt, 0)
}

export function isAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
