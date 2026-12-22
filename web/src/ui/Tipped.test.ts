// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Tipped } from './Tipped.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
const anchor = () => host.querySelector<HTMLElement>('.tipped')!
const shown = () => host.querySelector('.tip') !== null

/** A press as the browser sends it: the pointer, the focus it brings, the click. */
const press = (pointerType: string) =>
  act(async () => {
    const down = new Event('pointerdown', { bubbles: true })
    Object.defineProperty(down, 'pointerType', { value: pointerType })
    anchor().dispatchEvent(down)
    anchor().focus()
    anchor().click()
  })

const focus = (visible: boolean) =>
  act(async () => {
    vi.spyOn(anchor(), 'matches').mockImplementation((selector) => selector === ':focus-visible' && visible)
    anchor().focus()
  })

beforeEach(async () => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(Tipped, { tip: 'What it is', focusable: true, children: 'Name' })))
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

it('opens by a tap and closes by the next one', async () => {
  await press('touch')
  expect(shown()).toBe(true)
  await press('touch')
  expect(shown()).toBe(false)
  await press('touch')
  expect(shown()).toBe(true)
})

it('stays under the mouse, which already opened it by pointing', async () => {
  await press('mouse')
  await press('mouse')
  expect(shown()).toBe(true)
})

it('opens on the focus of the keyboard, not on one a closed window gives back', async () => {
  await focus(false)
  expect(shown()).toBe(false)
  await act(async () => anchor().blur())
  await focus(true)
  expect(shown()).toBe(true)
})
