// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FAST_MS } from '../ui/motion.js'
import { usePopover } from './usePopover.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let open: () => boolean
let panel: () => { mounted: boolean; leaving: boolean }
let reopen: () => void

function Probe() {
  const popover = usePopover()
  open = () => popover.open
  panel = () => ({ mounted: popover.mounted, leaving: popover.leaving })
  reopen = () => popover.setOpen(true)
  useEffect(() => popover.setOpen(true), [])
  return createElement('div', { ref: popover.rootRef, id: 'popover' },
    createElement('button', { id: 'toggle', 'aria-expanded': popover.open }),
    popover.open && createElement('input', { id: 'inside' }))
}

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div><dialog id="card" open><button id="in-card"></button></dialog>'
  root = createRoot(document.getElementById('app')!)
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(Probe))))
})

afterEach(() => act(() => root.unmount()))

const press = (id: string) => act(() => void document.getElementById(id)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
const escape = (id: string) => act(() => void document.getElementById(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

describe('a panel on its way out (BTN-2234)', () => {
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  it('stays, leaving, for the fade and then goes', async () => {
    expect(panel()).toEqual({ mounted: true, leaving: false })
    await press('app')
    expect(panel()).toEqual({ mounted: true, leaving: true })
    await wait(FAST_MS - 10)
    expect(panel().mounted).toBe(true)
    await wait(20)
    expect(panel()).toEqual({ mounted: false, leaving: false })
  })

  it('opened again on its way out stays', async () => {
    await press('app')
    await wait(50)
    await act(async () => reopen())
    await wait(FAST_MS * 2)
    expect(panel()).toEqual({ mounted: true, leaving: false })
  })

  it('goes at once with reduced motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await press('app')
    expect(panel().mounted).toBe(false)
  })
})

describe('the focus after Escape (BTN-2231)', () => {
  it('goes back to the button from inside the popover', async () => {
    document.getElementById('inside')!.focus()
    await escape('inside')
    expect(open()).toBe(false)
    expect(document.activeElement?.id).toBe('toggle')
  })

  it('is left where it was outside the popover', async () => {
    document.getElementById('in-card')!.focus()
    await escape('app')
    expect(document.activeElement?.id).toBe('in-card')
  })
})

describe('a popover under a dialog (BTN-2027)', () => {
  it('stays open on a press inside the dialog above it and closes on a press outside both', async () => {
    expect(open()).toBe(true)
    await press('in-card')
    expect(open()).toBe(true)
    await press('card')
    expect(open()).toBe(true)
    await press('app')
    expect(open()).toBe(false)
  })

  it('leaves an Escape inside the dialog above to the dialog and closes on its own Escape', async () => {
    await escape('in-card')
    expect(open()).toBe(true)
    await escape('app')
    expect(open()).toBe(false)
  })
})
