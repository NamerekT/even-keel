// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toast, ToastPresence, ToastStack, useToastTimer } from './Toast.js'
import { watchWindows } from './windowStack.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const TOAST_MS = 8_000

let host: HTMLElement
let root: Root
let stop: () => void

/** A toast that holds state of its own, and a bar of its time. */
function Counted() {
  const [count, setCount] = useState(0)
  const timer = useToastTimer(TOAST_MS, () => {})
  return createElement(Toast, { source: 'Even Keel', title: `Pressed ${count}`, actions: [{ label: 'Press', onClick: () => setCount(count + 1) }], timer })
}

const corner = () => document.querySelector<HTMLElement>('.toasts')!
const title = () => corner().querySelector('.toast__title')!.textContent
const press = () => act(async () => corner().querySelector('button')!.click())
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

async function opened() {
  const window = document.body.appendChild(document.createElement('dialog'))
  await act(async () => window.showModal())
  await settle()
  return window
}

async function closed(window: HTMLDialogElement) {
  await act(async () => window.close())
  await settle()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  stop = watchWindows()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(ToastStack, null, createElement(ToastPresence, null, createElement(Counted)))))
})

afterEach(async () => {
  await act(async () => root.unmount())
  stop()
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('the stack of toasts under a modal window', () => {
  it('goes into the window on top and back, its toasts keeping what they hold', async () => {
    expect(host.contains(corner())).toBe(true)
    await press()
    const first = await opened()
    expect(first.contains(corner())).toBe(true)
    await press()
    const second = await opened()
    expect(second.contains(corner())).toBe(true)
    expect(title()).toBe('Pressed 2')
    await closed(second)
    expect(first.contains(corner())).toBe(true)
    await closed(first)
    expect(host.contains(corner())).toBe(true)
    expect(title()).toBe('Pressed 2')
    expect(document.querySelectorAll('.toasts')).toHaveLength(1)
  })

  it('comes back from a window taken out of the page without closing', async () => {
    const window = await opened()
    await act(async () => window.remove())
    await settle()
    expect(host.contains(corner())).toBe(true)
  })

  it('is a popover in a window, so no move or clip of the window reaches it', async () => {
    const show = vi.fn()
    corner().showPopover = show
    const window = await opened()
    expect(corner().getAttribute('popover')).toBe('manual')
    expect(show).toHaveBeenCalledOnce()
    await closed(window)
    expect(corner().hasAttribute('popover')).toBe(false)
  })

  it('goes with its owner, out of the window too', async () => {
    const window = await opened()
    await act(async () => root.render(null))
    expect(window.querySelector('.toasts')).toBeNull()
  })

  // A moved element starts its animations over, while the clock of the toast goes on.
  it('keeps a bar where the time of its toast stands', async () => {
    const bar = corner().querySelector<HTMLElement>('.toast__bar')!
    const run = { currentTime: 0 }
    bar.getAnimations = () => [run] as never
    await settle(3_000)
    await opened()
    expect(run.currentTime).toBe(3_000)
  })
})
