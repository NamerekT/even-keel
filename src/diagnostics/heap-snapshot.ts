import { mkdir, readdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setHeapSnapshotNearHeapLimit } from 'node:v8'

/** The name Node gives a snapshot it writes near the heap limit: `Heap.<date>.<time>.<pid>.<thread>.<seq>.heapsnapshot`. */
const SNAPSHOT = /^Heap\.\d{8}\.\d{6}\.\d+\.\d+\.\d{3}\.heapsnapshot$/

export interface HeapSnapshotOptions {
  /** Where Node writes the snapshot: the process's working folder, as `--diagnostic-dir` cannot be set from inside. */
  cwd: string
  logsDir: string
  env: NodeJS.ProcessEnv
  log: (line: string) => void
  arm?: (limit: number) => void
}

const snapshotsIn = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile() && SNAPSHOT.test(entry.name)).map((entry) => entry.name).sort()

/**
 * A process that runs out of heap writes one snapshot of it first (BTN-1835): the next start moves it from the working
 * folder into the logs and names it. A snapshot is as big as the heap, gigabytes, so none is armed while one is kept.
 */
export async function armHeapSnapshot({ cwd, logsDir, env, log, arm = setHeapSnapshotNearHeapLimit }: HeapSnapshotOptions): Promise<void> {
  for (const name of await snapshotsIn(cwd)) {
    const target = join(logsDir, name)
    try {
      await mkdir(logsDir, { recursive: true })
      await rename(join(cwd, name), target)
      const { size } = await stat(target)
      log(`heap: the process before this one ran out of memory; its heap snapshot (${Math.round(size / 2 ** 20)} MB) is ${target}`)
    } catch (error) {
      log(`heap: the process before this one ran out of memory; its heap snapshot ${join(cwd, name)} stays there: ${String(error)}`)
    }
  }
  if (env.EVEN_KEEL_HEAP_SNAPSHOT === '0') return
  // A snapshot that could not be moved stays in the working folder and counts as kept too.
  const kept = await Promise.all([logsDir, cwd].map(async (dir) => (await snapshotsIn(dir)).map((name) => join(dir, name))))
  const first = kept.flat()[0]
  if (first !== undefined) return log(`heap: no new snapshot near the heap limit while ${first} is kept; delete it once it is read`)
  arm(1)
}
