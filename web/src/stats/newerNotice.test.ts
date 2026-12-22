// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({ state: null as unknown, send: vi.fn() }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live.state }) }))
vi.mock('../live/useCommand.js', () => ({ useCommand: () => ({ send: live.send, sending: false, failure: null }) }))

const { AnswerNotice } = await import('./common.js')
const { UpdateProgressToast, UpdateWindow } = await import('../layout/Updates.js')

const updates = { current: '0.1.0', available: null, notes: [], source: 'git', blocked: null, canRestart: true, previous: null, progress: null as unknown, result: null }
const stateWith = (extra: Partial<typeof updates> = {}, { check = true, startedAt = 'first' } = {}) => ({ startedAt, updates: { ...updates, ...extra }, config: { shared: { updates: { check } } } })

let root: Root
let host: HTMLElement

const render = (restart: boolean) => {
  const loaded = { key: 'k', answer: { state: 'newer' as const, version: 3, known: 2, restart } }
  return act(async () => root.render(createElement(MemoryRouter, null, createElement(AnswerNotice, { loaded }), createElement(UpdateWindow), createElement(UpdateProgressToast))))
}
const button = (label: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === label)

beforeEach(() => {
  live.send.mockReset()
  live.state = stateWith()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  // Whether the window is open outlives the tree.
  await act(async () => host.querySelector<HTMLElement>('dialog .panel__close')?.click())
  await act(async () => root.unmount())
  host.remove()
})

describe('the notice of a Tally database newer than the code (BTN-2275)', () => {
  it('opens the update window, which has a way on without a newer release', async () => {
    await render(false)
    await act(async () => button(t.stats.openUpdates)!.click())
    expect(host.querySelector('dialog')?.textContent).toContain(t.updates.howByHand)
  })

  it('says in the window that the check for new versions is off', async () => {
    live.state = stateWith({}, { check: false })
    await render(false)
    await act(async () => button(t.stats.openUpdates)!.click())
    const text = host.querySelector('dialog')?.textContent
    expect(text).toContain(t.updates.checkOff)
    expect(text).not.toContain(t.updates.upToDate)
  })

  it('restarts the service where the page can', async () => {
    await render(true)
    await act(async () => button(t.stats.restartNow)!.click())
    expect(live.send).toHaveBeenCalledWith('updates/restart')
  })

  it('leaves only the words where nothing would start the service again', async () => {
    live.state = stateWith({ canRestart: false })
    await render(true)
    expect(host.textContent).toContain(t.stats.restart(3, 2))
    expect(host.querySelector('button')).toBeNull()
  })

  it('reloads the page after the restart, the version number the same', async () => {
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {})
    live.state = stateWith({ progress: { mode: 'restart', target: '0.1.0', phase: 'running', waiting: [] } })
    await render(true)
    expect(button(t.stats.restartNow)!.disabled).toBe(true)
    expect(reload).not.toHaveBeenCalled()
    live.state = stateWith({}, { startedAt: 'second' })
    await render(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
