import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ForksPoolWorker, type PoolOptions, type PoolTask, type WorkerRequest } from 'vitest/node'
import { recycledForks } from './vitest-recycled-forks.js'

const RUN = `
const [root, pool] = process.argv.slice(1)
const { startVitest } = await import('vitest/node')
const { recycledForks } = await import(pool)
const vitest = await startVitest('test', [], {
  root, config: false, run: true, watch: false, globals: true, reporters: ['dot'], include: ['*.test.js'],
  pool: recycledForks(2), isolate: false, maxWorkers: 2,
})
await vitest.close()
`

describe('recycledForks', () => {
  afterEach(() => { vi.restoreAllMocks() })

  // Vitest asks `canReuse` instead of comparing the environments itself.
  it('does not take a file of another environment', () => {
    vi.spyOn(ForksPoolWorker.prototype, 'send').mockImplementation(() => {})
    const stream = process.stdout
    const worker = recycledForks(2).createPoolWorker({
      distPath: '', execArgv: [], env: {}, project: { vitest: { logger: { outputStream: stream, errorStream: stream } } },
    } as unknown as PoolOptions)
    const context = (environment: string) => ({ files: [{ filepath: 'a.test.ts' }], environment: { name: environment, options: null } })
    worker.send({ type: 'run', context: context('node') } as unknown as WorkerRequest)

    expect(worker.canReuse?.({ context: context('node') } as unknown as PoolTask)).toBe(true)
    expect(worker.canReuse?.({ context: context('happy-dom') } as unknown as PoolTask)).toBe(false)
  })

  it('has a fresh worker take over after so many files, in a real run (BTN-2340)', { timeout: 60_000 }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-recycled-forks-')))
    try {
      const log = join(root, 'files.log')
      for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
        writeFileSync(join(root, `${name}.test.js`), `import { appendFileSync } from 'node:fs'\nit('passes', () => appendFileSync(${JSON.stringify(log)}, process.pid + '\\n'))\n`)
      }

      // Without the variables of this run's own worker: the inner vitest is a run of its own.
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST')))
      await promisify(execFile)(process.execPath, ['--input-type=module', '-e', RUN, root, new URL('vitest-recycled-forks.ts', import.meta.url).href], {
        cwd: fileURLToPath(new URL('..', import.meta.url)), env,
      })

      const files = new Map<string, number>()
      for (const pid of readFileSync(log, 'utf8').trim().split('\n')) files.set(pid, (files.get(pid) ?? 0) + 1)
      expect([...files.values()].reduce((sum, count) => sum + count, 0)).toBe(6)
      expect(Math.max(...files.values()), 'no worker runs a third file').toBe(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
