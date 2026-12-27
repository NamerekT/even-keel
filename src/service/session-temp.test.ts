import { describe, expect, it, vi } from 'vitest'
import type { LaunchEntry } from '../chain/model.js'
import type { TempFolder, TempTarget } from '../sessions/job-temp.js'
import type { TaskStatus } from '../tracker/model.js'
import { TEMP_IDLE_MS, TEMP_SOON_MS, TempSweep, type TempSweepDeps } from './session-temp.js'

const NOW = Date.parse('2026-01-20T12:00:00Z')
const IDLE = { idleBefore: NOW - TEMP_IDLE_MS }
const PROJECT = 'project-guid'

const sessionOf = (job: string) => `${job}-aaaa-bbbb-cccc-000000000001`
const folder = (job: string, sessionIds = [sessionOf(job)]): TempFolder => ({ home: 'global', job, sessionIds })
const launch = (job: string, task: string): LaunchEntry => ({ sessionId: sessionOf(job), task, project: PROJECT, at: '2026-01-01T00:00:00Z' }) as LaunchEntry
const status = (category: TaskStatus['category']): TaskStatus => ({ name: category, category }) as TaskStatus

function sweep(folders: TempFolder[], deps: Partial<TempSweepDeps> = {}) {
  const cleaned: TempTarget[] = []
  const log: string[] = []
  const temp = { list: async () => folders, clean: async (targets: TempTarget[]) => void cleaned.push(...targets) }
  const made = new TempSweep({
    machines: () => ['own'],
    temp: () => temp,
    launches: () => [],
    chats: async () => [],
    skipped: () => [],
    statuses: async () => new Map(),
    now: () => NOW,
    log: (line) => log.push(line),
    ...deps,
  })
  return { sweep: made, cleaned, log }
}

/** One launched task of job `11111111`, in the tracker as `found` says. */
async function ofTask(found: TaskStatus | null | undefined, deps: Partial<TempSweepDeps> = {}) {
  const { sweep: made, cleaned } = sweep([folder('11111111')], {
    launches: () => [launch('11111111', 'ABC-1')],
    statuses: async () => new Map(found === undefined ? [] : [['ABC-1', found]]),
    ...deps,
  })
  await made.run()
  return cleaned
}

describe('TempSweep', () => {
  it('cleans a done task’s session as soon as it is at rest', async () => {
    expect(await ofTask(status('Won'))).toEqual([{ home: 'global', job: '11111111' }])
  })

  it('cleans after 7 idle days for a task closed without Done, gone from the tracker, or skipped', async () => {
    const target = { home: 'global', job: '11111111', ...IDLE }
    expect(await ofTask(status('Lost'))).toEqual([target])
    expect(await ofTask(null)).toEqual([target])
    expect(await ofTask(status('Active'), { skipped: () => ['ABC-1'] })).toEqual([target])
  })

  it('leaves an open task, and one whose status could not be read', async () => {
    expect(await ofTask(status('Active'))).toEqual([])
    expect(await ofTask(undefined)).toEqual([])
  })

  it('leaves a session it does not remember', async () => {
    const { sweep: made, cleaned } = sweep([folder('99999999')], { launches: () => [launch('11111111', 'ABC-1')] })
    await made.run()
    expect(cleaned).toEqual([])
  })

  it('knows a session by the job’s name when the job has no state', async () => {
    const { sweep: made, cleaned } = sweep([folder('11111111', [])], {
      launches: () => [launch('11111111', 'ABC-1')],
      statuses: async () => new Map([['ABC-1', status('Won')]]),
    })
    await made.run()
    expect(cleaned).toEqual([{ home: 'global', job: '11111111' }])
  })

  it('cleans a fix session by the idle rule, asking no tracker', async () => {
    const statuses = vi.fn(async () => new Map<string, TaskStatus | null>())
    const { sweep: made, cleaned } = sweep([folder('11111111')], { launches: () => [launch('11111111', 'ABC-FIX.2')], statuses })
    await made.run()
    expect(cleaned).toEqual([{ home: 'global', job: '11111111', ...IDLE }])
    expect(statuses).not.toHaveBeenCalled()
  })

  it('cleans a chat’s session only after 7 days without messages', async () => {
    const { sweep: made, cleaned } = sweep([folder('11111111'), folder('22222222')], {
      chats: async () => [
        { sessionId: sessionOf('11111111'), lastAt: NOW - TEMP_IDLE_MS - 1 },
        { sessionId: sessionOf('22222222'), lastAt: NOW - TEMP_IDLE_MS + 1 },
      ],
    })
    await made.run()
    expect(cleaned).toEqual([{ home: 'global', job: '11111111', ...IDLE }])
  })

  it('goes on to the next machine when one does not answer', async () => {
    const answering = { list: async () => [folder('11111111')], clean: vi.fn(async () => {}) }
    const { sweep: made, log } = sweep([], {
      machines: () => ['old', 'own'],
      temp: (machine) => (machine === 'own' ? answering : { list: () => Promise.reject(new Error('no such command')), clean: async () => {} }),
      launches: () => [launch('11111111', 'ABC-1')],
      statuses: async () => new Map([['ABC-1', status('Won')]]),
    })
    await made.run()
    expect(answering.clean).toHaveBeenCalledOnce()
    expect(log.join('\n')).toContain('no such command')
  })

  it('runs once a minute after the tasks done meanwhile', async () => {
    vi.useFakeTimers()
    try {
      const list = vi.fn(async () => [])
      const { sweep: made } = sweep([], { temp: () => ({ list, clean: async () => {} }) })

      made.soon()
      made.soon()
      await vi.advanceTimersByTimeAsync(TEMP_SOON_MS)
      expect(list).toHaveBeenCalledOnce()

      made.soon()
      await vi.advanceTimersByTimeAsync(TEMP_SOON_MS)
      expect(list).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
