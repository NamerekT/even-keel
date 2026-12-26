// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeaksQuery, type OverEstimateLeak, type OverEstimateRow, type StatsLeaks } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { fakeLeaks } from '../live/fakeLeaks.js'
import { AdviceModal } from './AdviceModal.js'
import { findingRows } from './findings.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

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

async function advice(overEstimate: Partial<OverEstimateLeak>): Promise<HTMLElement> {
  const leaks: StatsLeaks = { ...base, overEstimate: { over: true, closed: 96, count: 0, rows: [], waited: none, ...overEstimate } }
  const row = findingRows(leaks, null).find((each) => each.id === 'overEstimate')!
  const modal = createElement(AdviceModal, { row, leaks, inventory: null, project: 'ABC', projectId: 'id-abc', names: {}, onNorm: () => {}, onClose: () => {} })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(createElement(MemoryRouter, {}, modal)))
  return document.querySelector<HTMLElement>('.leaks-advice')!
}

const texts = (within: Element, selector: string) => [...within.querySelectorAll(selector)].map((each) => each.textContent)
const { do: work, doWaited: wait, commands } = t.leaks.overEstimate

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })))

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

it('advises to split where it was the work, naming the tasks a split was offered for, with no word of commands', async () => {
  const modal = await advice({ count: 2, rows: [task({ task: 'ABC-3', splitOffered: true }), task({})] })
  expect(texts(modal, 'li')).toEqual([...work, t.leaks.overEstimate.doOffered('ABC-3')])
  expect(modal.textContent).not.toContain(commands.title)
})

it('advises on the commands alone where it was the wait, and names the longest of them', async () => {
  const modal = await advice({ waited: { count: 35, minutes: 1_132, rows: [waiting] } })
  expect(texts(modal, 'li')).toEqual(wait)
  expect(texts(modal, '.leaks-advice__text')).toEqual([t.leaks.overEstimate.whyWaited(35, 96, '19 h')])
  const [tasks, longest] = [...modal.querySelectorAll('tbody')]
  expect(texts(tasks!, 'td').slice(1)).toEqual(['10 min', '9 min', '1 h 08 min', '×0.9'])
  expect(texts(longest!, 'tr')).toEqual(['npm testABC-2241 min', 'npm run buildABC-2219 min'])
})

it('gives both, each to its own cause, the tasks that only waited after the ones over by work', async () => {
  const modal = await advice({ count: 1, rows: [task({})], waited: { count: 1, minutes: 68, rows: [waiting] } })
  expect(texts(modal, 'li')).toEqual([...work, ...wait])
  expect(texts(modal.querySelector('tbody')!, 'a.leaks-task__key')).toEqual(['ABC-1', 'ABC-2'])
})
