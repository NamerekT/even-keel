import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { isLargeRun, waitForTurn } from './run-queue.js'
import { createRunRoot, removeRunRoot, RUNS_FOLDER, sweepRuns, TEMP_KEYS } from './temp-root.js'

declare module 'vitest' {
  export interface ProvidedContext {
    /** How long the run waited for other large runs of the machine: `LastRunReporter` takes it off the run's time. */
    queuedMs: number
  }
}

/**
 * The run's own temp folder (docs/storage.md, "Tests"). Runs before the other global setups: the workers and their
 * child processes take `process.env` when the pool starts, so `os.tmpdir()` points into the root everywhere.
 * A large run waits here for its turn, before anything it would load the machine with (docs/tests.md, "Large runs wait for each other").
 */
export default async function setup(project?: TestProject): Promise<() => void> {
  const base = join(tmpdir(), RUNS_FOLDER)
  sweepRuns(base)
  // The files as the filters, `related` and the projects left them; a shard is counted as the whole run it is a part of.
  const files = project?.vitest.state.getPaths().length ?? 0
  const large = isLargeRun({ files, watch: project?.vitest.config.watch ?? false, ci: Boolean(process.env.CI) })
  const mark = { pid: process.pid, started: Date.now(), files, folder: process.cwd() }
  const root = createRunRoot(base, large ? { ...mark, queue: { ticket: null, began: null } } : mark)
  if (project !== undefined) project.provide('queuedMs', large ? await turnOf(project, base, root) : 0)
  const saved = TEMP_KEYS.map((key) => [key, process.env[key]] as const)
  for (const key of TEMP_KEYS) process.env[key] = root
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    const left = removeRunRoot(root)
    if (left > 0) console.warn(`test temp root ${root}: ${left} entries left behind, the next run removes them`)
  }
}

async function turnOf(project: TestProject, base: string, root: string): Promise<number> {
  const cancel = new AbortController()
  const off = project.vitest.onCancel(() => cancel.abort())
  try {
    return await waitForTurn({ base, root, signal: cancel.signal, print: (line) => project.vitest.logger.error(line) })
  } catch (error) {
    removeRunRoot(root)
    throw error
  } finally {
    off()
  }
}
