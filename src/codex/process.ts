import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const QUERY_TIMEOUT_MS = 5_000
export const APPEAR_TIMEOUT_MS = 60_000
const SNAPSHOT_MS = 60_000
/** The last Windows listing; a process that gives no start time is kept as `undefined`. */
let starts = new Map<number, number | undefined>()
let startsAt = -Infinity
let listing: Promise<void> | undefined
let clockTicks: Promise<number> | undefined

export function turnStartedAt(out: string): number | undefined {
  const match = /-(\d+)\.jsonl$/.exec(out)
  return match === null ? undefined : finite(Number(match[1]))
}

/** A younger process has reused the turn's pid; unknown times preserve the existing behaviour. */
export function processBelongsToTurn(startedAt: number | undefined, turnAt: number | undefined, appearTimeoutMs = APPEAR_TIMEOUT_MS): boolean {
  return startedAt === undefined || turnAt === undefined || startedAt <= turnAt + appearTimeoutMs
}

/**
 * A start time never changes, so Windows is listed only for a pid not listed yet and once a minute, which catches a
 * pid reused between two polls. All polls, of every adapter and account, share one listing.
 */
export async function polledProcessStartedAt(pid: number): Promise<number | undefined> {
  if (process.platform !== 'win32') return processStartedAt(pid)
  if (!starts.has(pid) || Date.now() - startsAt >= SNAPSHOT_MS) await (listing ??= listWindowsProcesses())
  return starts.get(pid)
}

/** Called by a liveness check that saw the process gone: Windows gives its pid to the next one. */
export function forgetProcessStart(pid: number): void {
  starts.delete(pid)
}

async function listWindowsProcesses(): Promise<void> {
  const at = Date.now()
  try {
    // Not `Get-Process`: without administrator rights its `StartTime` is empty for every service's process (EKR-271).
    const command = "Get-CimInstance Win32_Process -Property ProcessId,CreationDate | ForEach-Object { $start = ''; try { $start = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {}; '{0} {1}' -f $_.ProcessId, $start }"
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: QUERY_TIMEOUT_MS, windowsHide: true })
    const times = new Map<number, number | undefined>()
    for (const line of stdout.split(/\r?\n/)) {
      const match = /^(\d+)(?: (\d+))?$/.exec(line.trim())
      if (match !== null) times.set(Number(match[1]), match[2] === undefined ? undefined : Number(match[2]))
    }
    starts = times
    startsAt = at
  } catch {
    // An unavailable listing preserves the existing liveness behaviour and is asked for again.
  } finally {
    listing = undefined
  }
}

/** A fresh query before killing a tree: a poll's snapshot may predate a reused pid. */
export async function processStartedAt(pid: number): Promise<number | undefined> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined
  try {
    const options = { timeout: QUERY_TIMEOUT_MS, windowsHide: true }
    if (process.platform === 'win32') {
      const command = `Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' -Property CreationDate | ForEach-Object { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options)
      return stdout.trim() === '' ? undefined : finite(Number(stdout.trim()))
    }
    if (process.platform === 'linux') {
      const [stat, boot, frequency] = await Promise.all([
        readFile(`/proc/${pid}/stat`, 'utf8'),
        readFile('/proc/stat', 'utf8'),
        clockFrequency(),
      ])
      // Field 22 follows a parenthesised command name which may itself contain spaces or parentheses.
      const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)[19])
      const bootSeconds = /^btime (\d+)$/m.exec(boot)?.[1]
      if (bootSeconds === undefined) return undefined
      return finite((Number(bootSeconds) + ticks / frequency) * 1_000)
    }
    if (process.platform === 'darwin') {
      const { stdout } = await run('ps', ['-o', 'lstart=', '-p', String(pid)], { ...options, env: { ...process.env, LC_ALL: 'C' } })
      return finite(Date.parse(stdout.trim()))
    }
  } catch {
    // A missing process or an unavailable start time keeps the existing behaviour.
  }
  return undefined
}

/** Fixed while the system runs, and a spawn blocks the main thread: asked once, a failure asked again. */
function clockFrequency(): Promise<number> {
  return (clockTicks ??= run('getconf', ['CLK_TCK'], { timeout: QUERY_TIMEOUT_MS }).then(({ stdout }) => {
    const frequency = Number(stdout.trim())
    if (!(frequency > 0)) throw new Error('getconf gave no CLK_TCK')
    return frequency
  }).catch((error: unknown) => {
    clockTicks = undefined
    throw error
  }))
}

function finite(value: number): number | undefined {
  return Number.isFinite(value) ? value : undefined
}
