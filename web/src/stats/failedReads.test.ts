// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StatsAnswer, StatsHistory, StatsPeriod } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { StatsPage } from './StatsPage.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const TIMEOUT = { state: 'timeout' } as const
const DOWN = { state: 'error', error: 'connect ETIMEDOUT' } as const
const NEVER = new Promise<never>(() => {})

let source: LiveSource
let history: LiveSource['statsHistory']
let period: LiveSource['statsPeriod']
let root: Root
let host: HTMLElement

beforeEach(() => {
  source = createFakeSource('?delay=0')
  history = source.statsHistory.bind(source)
  period = source.statsPeriod.bind(source)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const fails = <T>(answer: Exclude<StatsAnswer<T>, { state: 'ok' }>) => async (): Promise<StatsAnswer<T>> => answer
/** Several turns: the sections below are asked for only after the top has answered. */
const settle = async () => {
  for (let turn = 0; turn < 4; turn++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)))
}

async function open(search: string, reads: { history?: LiveSource['statsHistory']; period?: LiveSource['statsPeriod'] }) {
  const asked: string[] = []
  source.statsHistory = reads.history ?? history
  const read = reads.period ?? period
  source.statsPeriod = (query) => {
    asked.push(`${query.from}…${query.to}`)
    return read(query)
  }
  const page = createElement(StatsPage, { state: source.snapshot().state! })
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(MemoryRouter, { initialEntries: [`/stats${search}`] }, page) })))
  await settle()
  return asked
}

const count = (selector: string) => host.querySelectorAll(selector).length
const said = (text: string) => host.textContent!.split(text).length - 1
const shorter = () => [...host.querySelectorAll('button')].find((each) => each.textContent === t.stats.shorter)
const press = async () => {
  await act(async () => shorter()!.click())
  await settle()
}
const reading = () => count(`[role="status"][aria-label="${t.stats.reading}"]`)
const projects = () => [...host.querySelectorAll('.projects__name')].map((each) => each.textContent)

/** A period of 7 days or less is read, a longer one is not: the fake's own answer under the limit. */
const shortOnly: LiveSource['statsPeriod'] = async (query) => (Date.parse(query.to) - Date.parse(query.from) > 6 * 86_400_000 ? TIMEOUT : period(query))

describe('/stats with a read that failed (BTN-2675)', () => {
  it('keeps everything of the period when only the history ran out of time', async () => {
    await open('', { history: fails<StatsHistory>(TIMEOUT) })
    expect(count('.stats-tiles')).toBeGreaterThan(0)
    expect(count('.spend')).toBe(0)
    expect(host.textContent).toContain(t.stats.tasks.title)
    expect(said(t.stats.timeout)).toBe(1)
    expect(shorter()).toBeUndefined()
    expect(host.textContent).not.toContain(t.stats.connectionLink)
    expect(projects()).toContain('ABC')
    // Amounts of the list come from the history: what the period has is not the whole spend of a project.
    expect(count('.projects__cost')).toBe(0)
  })

  it('keeps a chosen project and lets the filter be cleared without the history', async () => {
    await open('?projects=ABC,GONE', { history: fails<StatsHistory>(TIMEOUT) })
    expect(projects()).toEqual(expect.arrayContaining(['ABC', 'GONE']))
    const all = [...host.querySelectorAll('button')].find((each) => each.textContent === t.stats.projects.selectAll)!
    expect(all.disabled).toBe(false)
  })

  it('says in place of the tiles that the period ran out of time, with a shorter one a press away', async () => {
    const asked = await open('', { period: shortOnly })
    expect(count('.spend')).toBe(1)
    expect(count('.stats-tiles')).toBe(0)
    expect(said(t.stats.timeout)).toBe(1)
    await press()
    expect(new Set(asked).size).toBe(2)
    expect(count('.stats-tiles')).toBeGreaterThan(0)
    expect(said(t.stats.timeout)).toBe(0)
  })

  it('offers no shorter period than the one of 7 days', async () => {
    await open('?range=7d', { period: fails<StatsPeriod>(TIMEOUT) })
    expect(said(t.stats.timeout)).toBe(1)
    expect(shorter()).toBeUndefined()
  })

  it('shows the reading, not the old failure, once another period is asked for', async () => {
    await open('', { period: (query) => (Date.parse(query.to) - Date.parse(query.from) > 6 * 86_400_000 ? Promise.resolve(TIMEOUT) : NEVER) })
    await press()
    expect(said(t.stats.timeout)).toBe(0)
    expect(reading()).toBeGreaterThan(0)
  })

  it('says one thing once when both ran out of time, and reads the page on from a shorter period', async () => {
    await open('', { history: fails<StatsHistory>(TIMEOUT), period: shortOnly })
    expect(said(t.stats.timeout)).toBe(1)
    await press()
    expect(count('.stats-tiles')).toBeGreaterThan(0)
    expect(said(t.stats.timeout)).toBe(1)
    expect(shorter()).toBeUndefined()
  })

  it('does not wait for ever for "all time" when the history failed', async () => {
    const asked = await open('?range=all', { history: fails<StatsHistory>(TIMEOUT) })
    expect(asked).toEqual([])
    expect(reading()).toBe(0)
    expect(said(t.stats.timeout)).toBe(1)
    // Without the first day the header names the choice: today's date would read as a period of one day.
    expect(host.querySelector('.period__button')!.textContent).toContain(t.stats.period.presets.all)
    await press()
    expect(asked.length).toBe(1)
    expect(count('.stats-tiles')).toBeGreaterThan(0)
  })

  it('keeps the link to the connection for a database that is not there', async () => {
    await open('', { history: fails<StatsHistory>(DOWN), period: fails<StatsPeriod>(DOWN) })
    expect(said(t.stats.dbError(DOWN.error))).toBe(1)
    expect(host.textContent).toContain(t.stats.connectionLink)
    expect(said(t.stats.timeout)).toBe(0)
    expect(shorter()).toBeUndefined()
  })
})
