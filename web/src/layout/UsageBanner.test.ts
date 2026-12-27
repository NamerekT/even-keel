// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usageGroups, usageNotices } from './usageNotices.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live.state, command: vi.fn() }) }))
vi.mock('../live/useCommand.js', () => ({ useCommand: () => ({ send: vi.fn(), sending: false, failure: null }) }))

const { UsageBanner } = await import('./UsageBanner.js')

const account = (key: string, state: string) => ({ key, name: key, label: key, needsLogin: false, usage: { state, reason: null, since: '2026-01-01T00:00:00Z' } })
const view = { pool: [{ account: 'main' }, { account: 'spare' }], accounts: [account('main', 'off'), account('spare', 'unread')] }

function stateWith(noticesDismissed: Record<string, string>) {
  return { account: view, config: { shared: {}, projects: {} }, noticesDismissed }
}

let root: Root
let host: HTMLElement
let finish: () => void

const render = (dismissed: Record<string, string>) => {
  live.state = stateWith(dismissed)
  return act(async () => root.render(createElement(MemoryRouter, null, createElement(UsageBanner))))
}
const banners = () => [...host.querySelectorAll('.banner')].map((each) => each.textContent)

beforeEach(() => {
  // The fold's transition runs until the test ends it.
  const finished = new Promise<void>((resolve) => (finish = resolve))
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: () => [{ finished }] })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('a banner of limits a new sign-in gets back (BTN-2599)', () => {
  const runOut = (key: string) => ({ ...account(key, 'off'), agent: 'copilot', status: null, usage: { state: 'off', reason: { code: 'usage.copilotSignIn', params: {} }, since: '2026-01-01T00:00:00Z' } })
  const buttons = () => [...host.querySelectorAll('.banner__actions button')].map((each) => each.textContent)
  const show = async (accounts: object[]) => {
    live.state = { ...stateWith({}), account: { pool: [{ account: 'main' }, { account: 'spare' }], accounts } }
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(UsageBanner))))
  }

  it('offers the sign-in of the one account it names', async () => {
    await show([runOut('main')])
    expect(buttons()).toContain('Sign in')
  })

  it('leads to the accounts where it names several', async () => {
    await show([runOut('main'), runOut('spare')])
    expect(buttons()).toContain('Open Accounts')
    expect(buttons()).not.toContain('Sign in')
  })

  it('has no button for limits a sign-in does not bring back', async () => {
    await show([account('main', 'off')])
    expect(buttons()).not.toContain('Sign in')
    expect(buttons()).not.toContain('Open Accounts')
  })
})

describe('a dismissed group of the usage banner (BTN-2234)', () => {
  it('keeps its text until its fold has closed, the others stay open', async () => {
    const notices = usageNotices(view as never)
    expect(usageGroups(notices)).toHaveLength(2)
    await render({})
    const [first, second] = banners()
    expect(banners()).toHaveLength(2)

    await render({ [`usage:${notices[0]!.account}`]: notices[0]!.key })
    expect(banners()).toEqual([first, second])
    expect(host.querySelectorAll('.ui-fold__body--open')).toHaveLength(1)

    await act(async () => finish())
    expect(banners()).toEqual([second])
  })
})
