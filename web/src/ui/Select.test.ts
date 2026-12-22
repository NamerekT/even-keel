// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Select } from './Select.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

describe('a list opened by a press', () => {
  let root: Root
  let host: HTMLElement
  const picked = vi.fn()

  beforeEach(async () => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const options = ['one', 'two', 'three'].map((value) => ({ value, label: value }))
    await act(async () => root.render(createElement(Select, { value: 'one', options, onChange: picked })))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    document.body.replaceChildren()
  })

  // Safari gives a pressed button no focus, and a dispatched click gives none here either.
  it('takes the keys in a browser that does not focus a pressed button', async () => {
    const button = host.querySelector<HTMLButtonElement>('button.select')!
    expect(document.activeElement).toBe(document.body)
    await act(async () => button.click())
    expect(document.activeElement).toBe(button)
    await act(async () => void button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    await act(async () => void button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(picked).toHaveBeenCalledWith('two')
  })
})
