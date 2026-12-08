// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePopover } from './usePopover.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let open: () => boolean

function Probe() {
  const popover = usePopover()
  open = () => popover.open
  useEffect(() => popover.setOpen(true), [])
  return createElement('div', { ref: popover.rootRef, id: 'popover' })
}

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div><dialog id="card" open><button id="in-card"></button></dialog>'
  root = createRoot(document.getElementById('app')!)
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(Probe))))
})

afterEach(() => act(() => root.unmount()))

const press = (id: string) => act(() => void document.getElementById(id)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
const escape = (id: string) => act(() => void document.getElementById(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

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
