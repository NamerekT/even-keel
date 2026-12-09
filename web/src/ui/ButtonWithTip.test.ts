// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ButtonWithTip } from './ButtonWithTip.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement

const render = async (busy: boolean) =>
  act(async () =>
    root.render(
      createElement(ButtonWithTip, {
        label: 'Help',
        tip: 'What a press does',
        action: createElement('button', { type: 'button', className: 'button', 'aria-busy': busy ? true : undefined }, 'Start'),
      }),
    ),
  )

const trigger = () => host.querySelector<HTMLButtonElement>('.button-with-tip__trigger')!
const tipShown = () => host.querySelector('[role="tooltip"]') !== null

beforeEach(async () => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await render(false)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

it('keeps the help pressable while the action is idle', () => {
  expect(trigger().inert).toBe(false)
})

it('takes the help out of reach and closes its tip while the action is busy', async () => {
  await act(async () => trigger().click())
  expect(tipShown()).toBe(true)
  await render(true)
  expect(trigger().inert).toBe(true)
  expect(tipShown()).toBe(false)
})

it('gives the help back when the action is done', async () => {
  await render(true)
  await render(false)
  expect(trigger().inert).toBe(false)
})

it('follows a busy mark the action sets on itself', async () => {
  await act(async () => host.querySelector('.button-with-tip > .button')!.setAttribute('aria-busy', 'true'))
  expect(trigger().inert).toBe(true)
})
