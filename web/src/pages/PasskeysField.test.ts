// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppPasskeys, EvenKeelApp } from '../desktop/bridge.js'
import { PasskeysField } from './PasskeysField.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
let held: boolean

const passkeys: AppPasskeys = { held: async () => held, hold: vi.fn(async (on: boolean) => (held = on)) }
const show = () => act(async () => root.render(createElement(PasskeysField)))
const the = () => host.querySelector<HTMLButtonElement>('[role="switch"]')

beforeEach(() => {
  held = false
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete window.evenKeelApp
  vi.clearAllMocks()
})

describe('the setting of passkeys (BTN-2710)', () => {
  it('is not in a browser, nor in an app that cannot', async () => {
    await show()
    expect(host.textContent).toBe('')
    window.evenKeelApp = { can: ['downloads'] } as unknown as EvenKeelApp
    await act(async () => root.render(createElement(PasskeysField, { key: 'anew' })))
    expect(host.textContent).toBe('')
  })

  it('shows what the app keeps, and tells the app of a press', async () => {
    held = true
    window.evenKeelApp = { can: ['passkeys'], passkeys } as unknown as EvenKeelApp
    await show()
    expect(the()!.getAttribute('aria-checked')).toBe('true')
    await act(async () => the()!.click())
    expect(passkeys.hold).toHaveBeenCalledWith(false)
    expect(the()!.getAttribute('aria-checked')).toBe('false')
  })
})
