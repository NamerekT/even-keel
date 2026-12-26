// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeaksQuery, type OverEstimateLeak, type OverEstimateRow, type StatsLeaks } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { fakeLeaks } from '../live/fakeLeaks.js'
import { FindingModal } from './FindingModal.js'
import { findingRows } from './findings.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const source = createFakeSource('?delay=0')
const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-30', project: 'id-abc' }
const answer = fakeLeaks(null, query, 'ABC', DEFAULT_LEAK_NORMS)
const base = answer.state === 'ok' ? answer.data : (undefined as never)

const task = (change: Partial<OverEstimateRow>): OverEstimateRow => ({
  task: 'ABC-1', title: null, estimateMin: 10, workMin: 40, waitMin: 0, ratio: 4, splitOffered: false, commands: [], ...change,
})
const command = (name: string, minutes: number) => ({ command: name, times: 2, minutes, sessionId: 's1', callId: 'c1' })
const none = { count: 0, minutes: 0, rows: [] }
const waiting = task({ task: 'ABC-2', workMin: 9, waitMin: 68, ratio: 0.9, commands: [command('npm test', 41), command('npm run build', 19)] })

let root: Root

async function open(overEstimate: Partial<OverEstimateLeak>): Promise<HTMLElement> {
  const leaks: StatsLeaks = { ...base, overEstimate: { over: true, closed: 96, count: 0, rows: [], waited: none, ...overEstimate } }
  const row = findingRows(leaks, null).find((each) => each.id === 'overEstimate')!
  const modal = createElement(FindingModal, {
    row, query, leaks, inventory: null, project: 'ABC', projectId: 'id-abc', period: 'November', names: {}, onUnused: () => {}, onNorm: () => {}, onClose: () => {},
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(MemoryRouter, {}, modal) })))
  const window = document.querySelector<HTMLElement>('.finding')!
  await act(async () => window.querySelector<HTMLButtonElement>('.finding__turn')!.click())
  return window
}

const texts = (within: Element, selector: string) => [...within.querySelectorAll(selector)].map((each) => each.textContent)
const advice = (window: Element) => texts(window, '.finding__why li')
const { do: work, doWaited: wait } = t.leaks.overEstimate

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })))

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

it('advises to split where it was the work, naming the tasks a split was offered for, with no word of commands', async () => {
  const window = await open({ count: 2, rows: [task({ task: 'ABC-3', splitOffered: true }), task({})] })
  expect(advice(window)).toEqual([...work, t.leaks.overEstimate.doOffered('ABC-3')])
  expect(window.querySelector('.finding__piece')).toBeNull()
  expect(window.querySelector('.finding__inside')!.textContent).toContain(t.leaks.window.notes.noCommands)
})

it('names the first few of many tasks a split was offered for, and counts the rest', async () => {
  const rows = Array.from({ length: 9 }, (_, index) => task({ task: `ABC-${index + 1}`, splitOffered: true }))
  expect(advice(await open({ count: 9, rows }))).toContain(t.leaks.overEstimate.doOffered('ABC-1, ABC-2, ABC-3, ABC-4, ABC-5 and 4 more'))
})

it('advises on the commands alone where it was the wait, and names the longest of them', async () => {
  const window = await open({ waited: { count: 35, minutes: 1_132, rows: [waiting] } })
  expect(advice(window)).toEqual(wait)
  expect(texts(window, '.finding__why > p')[0]).toBe(t.leaks.overEstimate.whyWaited(35, 96, '19 h'))
  expect(texts(window, '.finding__sub')).toEqual([t.leaks.window.subs.waited(35, 96).join('')])
  expect(texts(window, '.finding__fact dd')).toEqual(['10 min', '9 min', '1 h 08 min', '×0.9'])
  expect(texts(window, '.finding__piece')).toEqual(['npm test2 times41 min', 'npm run build2 times19 min'])
})

it('gives both, each to its own cause, the tasks that only waited under a heading of their own', async () => {
  const window = await open({ count: 1, rows: [task({})], waited: { count: 1, minutes: 68, rows: [waiting] } })
  expect(advice(window)).toEqual([...work, ...wait])
  const { byWork, byWait } = t.leaks.window.groups
  expect(texts(window, '.finding__list > *')).toEqual([byWork, 'ABC-1×4', byWait, 'ABC-21 h 08 min'])
})
