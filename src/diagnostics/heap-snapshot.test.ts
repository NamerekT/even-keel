import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { armHeapSnapshot } from './heap-snapshot.js'

const SNAPSHOT = 'Heap.20261128.172137.24412.0.001.heapsnapshot'

async function folders() {
  const cwd = await mkdtemp(join(tmpdir(), 'heap-'))
  return { cwd, logs: join(cwd, 'logs') }
}

it('arms a snapshot near the heap limit when no snapshot is kept', async () => {
  const { cwd, logs } = await folders()
  const arm = vi.fn()
  const log = vi.fn()
  await armHeapSnapshot({ cwd, logsDir: logs, env: {}, log, arm })
  expect(arm).toHaveBeenCalledWith(1)
  expect(log).not.toHaveBeenCalled()
})

it('moves the snapshot the last process left in its folder into the logs, names it and arms no new one', async () => {
  const { cwd, logs } = await folders()
  await writeFile(join(cwd, SNAPSHOT), 'x'.repeat(3 * 1024 * 1024))
  await writeFile(join(cwd, 'Heap.notes.txt'), 'not a snapshot')
  const arm = vi.fn()
  const log = vi.fn()
  await armHeapSnapshot({ cwd, logsDir: logs, env: {}, log, arm })
  expect(await readdir(logs)).toEqual([SNAPSHOT])
  expect((await readdir(cwd)).sort()).toEqual(['Heap.notes.txt', 'logs'])
  expect(log).toHaveBeenCalledWith(`heap: the process before this one ran out of memory; its heap snapshot (3 MB) is ${join(logs, SNAPSHOT)}`)
  expect(log).toHaveBeenCalledWith(`heap: no new snapshot near the heap limit while ${join(logs, SNAPSHOT)} is kept; delete it once it is read`)
  expect(arm).not.toHaveBeenCalled()
})

it('arms none while an older snapshot is kept in the logs', async () => {
  const { cwd, logs } = await folders()
  await mkdir(logs)
  await writeFile(join(logs, SNAPSHOT), 'old')
  const arm = vi.fn()
  const log = vi.fn()
  await armHeapSnapshot({ cwd, logsDir: logs, env: {}, log, arm })
  expect(arm).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalledTimes(1)
})

it('arms none when EVEN_KEEL_HEAP_SNAPSHOT is 0, and still moves a snapshot left behind', async () => {
  const { cwd, logs } = await folders()
  await writeFile(join(cwd, SNAPSHOT), 'x')
  const arm = vi.fn()
  await armHeapSnapshot({ cwd, logsDir: logs, env: { EVEN_KEEL_HEAP_SNAPSHOT: '0' }, log: vi.fn(), arm })
  expect(arm).not.toHaveBeenCalled()
  expect(await readdir(logs)).toEqual([SNAPSHOT])
})
