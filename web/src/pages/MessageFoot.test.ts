// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { AgoTime, MessageFoot } from './MessageFoot.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLDivElement
const writeText = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  writeText.mockClear()
  vi.useRealTimers()
})

const render = (props: Parameters<typeof MessageFoot>[0]) => act(() => root.render(createElement(MessageFoot, props)))
const copy = () => host.querySelector<HTMLButtonElement>('.message-foot__button')

it('copies the markdown of the message and shows a check for a second (BTN-1954)', async () => {
  render({ text: '**Done.**', at: '2026-06-15T11:35:00Z' })
  await act(async () => copy()!.click())
  expect(writeText).toHaveBeenCalledWith('**Done.**')
  expect(copy()!.getAttribute('aria-label')).toBe(t.common.commandCopied)
  act(() => vi.advanceTimersByTime(1_000))
  expect(copy()!.getAttribute('aria-label')).toBe(t.session.chat.message.copy)
})

it('says the time since the message and moves it on by itself', () => {
  render({ text: 'x', at: '2026-06-15T11:35:00Z' })
  const time = () => host.querySelector('time')!.textContent
  expect(time()).toBe('25 minutes ago')
  act(() => vi.advanceTimersByTime(60_000))
  expect(time()).toBe('26 minutes ago')
})

it('says it short in the left margin of a mid-turn step (BTN-1958)', () => {
  act(() => root.render(createElement(AgoTime, { at: '2026-06-15T11:35:00Z', hover: true })))
  expect(host.querySelector('time')!.textContent).toBe('25m ago')
})

it('has no copy button without a clipboard, and "Accept as answer" only when given', () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  const accept = vi.fn()
  render({ text: 'x', at: '2026-06-15T11:35:00Z', onAccept: accept })
  expect(copy()).toBeNull()
  const button = [...host.querySelectorAll('button')].find((each) => each.textContent === t.session.accept)!
  act(() => button.click())
  expect(accept).toHaveBeenCalledOnce()
})
