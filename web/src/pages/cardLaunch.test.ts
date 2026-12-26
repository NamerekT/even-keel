// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LostRunToast } from '../layout/LostRunToast.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { lostRun } from '../lostRun.js'
import { RUN_SETTLE_MS } from './runSaver.js'
import { TaskRunPick } from './TaskRunPick.js'
import { useRunSaver } from './useRunSaver.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | undefined
beforeEach(() => void vi.useFakeTimers())
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  lostRun.set(null)
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const Launch = ({ task }: { task: string }) => createElement(TaskRunPick, { key: task, task, launch: useRunSaver('ABC', task, () => {}) })

/** The card's "Launch" with the page's toast beside it; `show(null)` closes the card. */
async function bench(query = '') {
  const fake = createFakeSource(`?chain=pins&delay=0${query}`)
  const command = vi.fn(fake.command)
  const source = { ...fake, command } as LiveSource
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const show = (task: string | null) =>
    act(async () =>
      root!.render(
        createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: [task === null ? null : createElement(Launch, { key: 'card', task }), createElement(LostRunToast, { key: 'toast' })] })),
      ),
    )
  await show('ABC-7')
  const box = (name: string) => [...host.querySelectorAll<HTMLElement>('.machine-picker__machine')].find((row) => row.textContent!.includes(name))!.querySelector('input')!
  const press = (name: string) => act(async () => box(name).click())
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const saved = () => host.querySelector('.task-card__run-saved')!.hasAttribute('data-on')
  const machines = () => command.mock.calls.filter(([name]) => name === 'task/run').map(([, body]) => [(body as { task: string }).task, (body as { machines?: string[] }).machines])
  return { host, command, show, box, press, pass, saved, machines, run: (task: string) => source.snapshot().state!.runs.ABC?.[task] }
}

describe('"Launch" on the card saves by itself (BTN-2511)', () => {
  it('has no Save, folds two presses into one write and says "saved"', async () => {
    const { host, press, pass, saved, machines, run } = await bench()
    const before = run('ABC-7')?.machines ?? []
    await press('Example laptop')
    await press('Example desktop')
    expect(host.querySelector('.task-card__prop-head button:not(.inherit)')).toBeNull()
    expect(machines()).toEqual([])
    expect(saved()).toBe(false)
    await pass(RUN_SETTLE_MS)
    expect(machines()).toHaveLength(1)
    expect(run('ABC-7')?.machines ?? []).not.toEqual(before)
    expect(saved()).toBe(true)
    await pass(5_000)
    expect(saved()).toBe(false)
  })

  it('sends what waits when the card closes, able to outlive the page', async () => {
    const { command, show, press, machines } = await bench()
    await press('Example laptop')
    await show(null)
    expect(machines()).toHaveLength(1)
    expect(command.mock.lastCall![2]).toEqual({ keepalive: true })
    expect(lostRun.get()).toBeNull()
  })

  it('sends what waits to its own task when the card turns to another one', async () => {
    const { show, press, machines } = await bench()
    await press('Example laptop')
    await show('ABC-10')
    expect(machines().map(([task]) => task)).toEqual(['ABC-7'])
  })

  it('keeps a refused pick with the reason and a button, and tells of it in a toast once the card is closed', async () => {
    const { host, show, box, press, pass, machines } = await bench('&run=lost')
    const before = box('Example laptop').checked
    await press('Example laptop')
    await pass(RUN_SETTLE_MS)
    expect(box('Example laptop').checked).toBe(!before)
    const line = host.querySelector('.run-not-saved')!
    expect(line.textContent).toContain(t.card.run.notSaved)
    await act(async () => [...line.querySelectorAll('button')].find((each) => each.textContent === t.card.run.retry)!.click())
    expect(machines()).toHaveLength(2)
    expect(host.querySelector('.toast')).toBeNull()
    await show(null)
    await pass(0)
    expect(machines()).toHaveLength(3)
    expect(host.querySelector('.toast')!.textContent).toContain(t.card.run.lost('ABC-7'))
  })
})
