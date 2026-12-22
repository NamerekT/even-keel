// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackdropClose } from './backdrop.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
let still = false
let close: () => void
const popped = vi.fn()

function Window({ exit }: { exit: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, () => {}, { exit })
  useEffect(() => dialog.current?.showModal(), [])
  return createElement('dialog', { ref: dialog, className: 'window', ...backdrop }, createElement('button', { type: 'button' }, 'Inside'))
}

function Page({ exit = true }: { exit?: boolean }) {
  const [open, setOpen] = useState(true)
  close = () => setOpen(false)
  return createElement('section', null, open && createElement(Window, { exit }), createElement('p', null, 'After'))
}

const leaving = () => document.querySelector<HTMLDialogElement>('[data-window-leaving]')
const open = (exit = true) => act(async () => root.render(createElement(Page, { exit })))
const shut = () => act(async () => close())

beforeEach(() => {
  still = false
  popped.mockClear()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion') }))
  Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, value: popped })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover
})

describe('a window that goes away', () => {
  it('fades out in its place, shut and out of reach', async () => {
    await open()
    const window = document.querySelector('dialog')
    await shut()
    expect(leaving()).toBe(window)
    expect(leaving()!.nextElementSibling?.textContent).toBe('After')
    expect(leaving()!.open).toBe(false)
    expect(leaving()!.hasAttribute('inert')).toBe(true)
    expect(leaving()!.getAttribute('aria-hidden')).toBe('true')
    expect(popped).toHaveBeenCalledOnce()
  })

  it('is gone once its own fade ends, not at the end of an animation inside it', async () => {
    await open()
    await shut()
    leaving()!.querySelector('button')!.dispatchEvent(new Event('animationend', { bubbles: true }))
    expect(leaving()).not.toBeNull()
    leaving()!.dispatchEvent(new Event('animationend'))
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('is gone without the end of the fade too', async () => {
    await open()
    vi.useFakeTimers()
    await shut()
    expect(leaving()).not.toBeNull()
    vi.advanceTimersByTime(1000)
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('goes at once with reduced motion, and where the window has a way out of its own', async () => {
    still = true
    await open()
    await shut()
    expect(document.querySelector('dialog')).toBeNull()
    still = false
    await act(async () => root.unmount())
    root = createRoot(host)
    await open(false)
    await shut()
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('gives the focus back to what opened it', async () => {
    await open()
    const shown = vi.spyOn(document.querySelector('dialog')!, 'close')
    await shut()
    expect(shown).toHaveBeenCalledOnce()
  })

  it('leaves from the page when the whole place around it is gone', async () => {
    await open()
    await act(async () => root.render(null))
    expect(leaving()!.parentElement).toBe(document.body)
  })

  describe('opened from another window (BTN-2276)', () => {
    const outer = vi.fn()
    const Outer = ({ inner }: { inner: boolean }) => createElement('dialog', { onClose: outer }, inner && createElement(Window, { exit: true }))
    const draw = (inner: boolean) => act(async () => root.render(createElement(Outer, { inner })))
    beforeEach(() => {
      outer.mockClear()
      // A browser sends `close` in a task of its own; happy-dom sends it inside React's commit, where React hears nothing.
      vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) {
        this.removeAttribute('open')
        setTimeout(() => this.dispatchEvent(new Event('close')))
      })
    })
    afterEach(() => vi.restoreAllMocks())
    const task = () => act(async () => { await new Promise((done) => setTimeout(done)) })

    it('keeps its own close from that one, with the fade and without', async () => {
      await draw(true)
      await draw(false)
      expect(leaving()).not.toBeNull()
      await task()
      expect(outer).not.toHaveBeenCalled()
      still = true
      await draw(true)
      await draw(false)
      await task()
      expect(outer).not.toHaveBeenCalled()
    })

    it('opens under StrictMode without a close heard there', async () => {
      await act(async () => root.render(createElement(StrictMode, null, createElement(Outer, { inner: true }))))
      await task()
      expect(document.querySelector<HTMLDialogElement>('.window')!.open).toBe(true)
      expect(outer).not.toHaveBeenCalled()
    })
  })
})
