import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Report, ReportList } from '../reports/model.js'
import { DEFAULT_REPORTS } from '../reports/model.js'
import { scaled } from '../../test/slow-runner.js'
import { commitAndMerge } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'

const MINUTE = 60_000

describe('the reports of a project (BTN-2430)', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const list = () => run.answer('reports/list', { project: PROJECT_ID }) as Promise<ReportList>
  const told = () => run.service.eventLog.entries.filter(({ notice }) => notice.code === 'eventLog.report')

  it('comes at its hour with the task the chain closed and its lines, and is told of once, a restart too', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await run.start()
    const at = new Date(Date.now() + 30 * MINUTE).toISOString().slice(11, 16)
    const settings = { ...DEFAULT_REPORTS, on: true, zone: 'UTC', day: { on: true, at, from: at, to: at } }
    await run.answer('reports/settings', { project: PROJECT_ID, settings })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(await list()).toEqual({ rows: [], total: 0 })

    await run.pass(32 * MINUTE)
    await run.until(() => told().length > 0, 'the report told of')
    const { rows } = await list()
    expect(rows).toMatchObject([{ kind: 'day', done: 1, waits: 0 }])
    const report = (await run.answer('reports/get', { project: PROJECT_ID, report: rows[0]!.id })) as Report
    expect(report.data.done).toMatchObject([{ task: 'ABC-1', lines: { added: expect.any(Number) } }])
    expect(report.data.missing).toEqual([])
    expect(told()).toMatchObject([{ place: { view: 'report', project: PROJECT_ID, reports: [report.id] } }])

    await run.restart()
    await run.pass(5 * MINUTE)
    expect(told()).toHaveLength(1)
    expect((await list()).total).toBe(1)
  })
})
