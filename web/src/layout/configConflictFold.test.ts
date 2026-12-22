// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live.state, command: vi.fn() }) }))
vi.mock('../live/useCommand.js', () => ({ useCommand: () => ({ send: vi.fn(), sending: false, failure: null }) }))

const { ConfigConflictBanner, conflictMark } = await import('./ConfigConflictBanner.js')

const conflict = (file: string, hash: string) => ({
  file, machine: null, since: '2026-11-26T10:00:00Z', notice: notice('memory.configConflictAnywhere', { file }), hash, kept: 'a', other: 'b',
})
const conflicts = [conflict('settings.json', 'h1'), conflict('hooks/guard.mjs', 'h2')]

let root: Root
let host: HTMLElement
let finish: () => void

const render = (noticesDismissed: Record<string, string>) => {
  live.state = { configConflicts: conflicts, config: { shared: {}, projects: {} }, noticesDismissed }
  return act(async () => root.render(createElement(ConfigConflictBanner)))
}
const lines = () => host.querySelectorAll('.config-conflict').length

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

describe('a dismissed file of the configuration conflict (BTN-2234)', () => {
  it('keeps its line until its fold has closed, the other stays open', async () => {
    await render({})
    expect(lines()).toBe(2)

    await render({ [conflictMark(conflicts[0]!)]: 'h1' })
    expect(lines()).toBe(2)
    expect(host.querySelectorAll('.config-conflict__slot.ui-fold__body--open')).toHaveLength(1)

    await act(async () => finish())
    expect(lines()).toBe(1)
  })
})
