import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { signal } from '../agent/process.js'
import { descendantsOf, isAlive, killLeftovers, type ProcessRef } from '../claude/tree.js'
import { processStartedAt } from '../codex/process.js'

const run = promisify(execFile)
/** Linux gives a start time through the boot time, which moves with the clock. */
const SAME_START_MS = 2_000

/** Ends the browser's process and every process under it, not asking. */
export async function killBrowser(root: ProcessRef, log: (line: string) => void): Promise<void> {
  const under = (await descendantsOf(root, log)) ?? []
  try {
    if (process.platform === 'win32') await run('taskkill', ['/PID', String(root.pid), '/T', '/F'], { windowsHide: true })
    else signal(root.pid, 'SIGKILL')
  } catch {
    // already gone
  }
  await killLeftovers(under)
}

/**
 * The browsers' processes on the disk, one file a project: a service that was killed leaves them here, and the next one
 * ends what still runs. The browser itself quits when its pipe to the service breaks; this is for one that did not.
 */
export class RunningBrowsers {
  constructor(
    private readonly dir: string,
    private readonly log: (line: string) => void,
  ) {}

  async write(project: string, pid: number): Promise<void> {
    const startedAt = await processStartedAt(pid)
    if (startedAt === undefined || !isAlive(pid)) return
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, `${project}.json`), JSON.stringify({ pid, startedAt }))
  }

  drop(project: string): void {
    rmSync(join(this.dir, `${project}.json`), { force: true })
  }

  async killLeft(): Promise<void> {
    let files: string[]
    try {
      files = readdirSync(this.dir)
    } catch {
      return
    }
    for (const file of files) {
      const saved = readRef(join(this.dir, file))
      // A process of unknown age may be anyone's: only a sure match is killed.
      const now = saved === undefined || !isAlive(saved.pid) ? undefined : await processStartedAt(saved.pid)
      if (saved !== undefined && now !== undefined && Math.abs(now - saved.startedAt) <= SAME_START_MS) {
        this.log(`browser: ending the browser an earlier service left, pid ${saved.pid}`)
        await killBrowser({ pid: saved.pid, startedAt: now }, this.log)
      }
      rmSync(join(this.dir, file), { force: true })
    }
  }
}

function readRef(file: string): { pid: number; startedAt: number } | undefined {
  try {
    const { pid, startedAt } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 1 && typeof startedAt === 'number' ? { pid, startedAt } : undefined
  } catch {
    return undefined
  }
}
