// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MoreMenu } from './MoreMenu.js'
import { menuStep } from './usePopoverMenu.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

describe('menuStep', () => {
  it('goes round by arrows and to the ends by Home and End', () => {
    expect(menuStep('ArrowDown', 0, 3)).toBe(1)
    expect(menuStep('ArrowDown', 2, 3)).toBe(0)
    expect(menuStep('ArrowUp', 0, 3)).toBe(2)
    expect(menuStep('Home', 2, 3)).toBe(0)
    expect(menuStep('End', 0, 3)).toBe(2)
  })

  it('starts from the end an arrow comes from when nothing has the focus', () => {
    expect(menuStep('ArrowDown', -1, 3)).toBe(0)
    expect(menuStep('ArrowUp', -1, 3)).toBe(2)
  })

  it('leaves other keys and an empty menu alone', () => {
    expect(menuStep('a', 0, 3)).toBeUndefined()
    expect(menuStep('End', -1, 0)).toBeUndefined()
  })
})

describe('the focus of a menu that closes', () => {
  let root: Root
  let host: HTMLElement
  const button = () => host.querySelector<HTMLButtonElement>('.more-menu__quiet')!

  beforeEach(async () => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root.render(createElement(MoreMenu, { items: [{ label: 'Archive', pick: () => {} }], label: 'More', quiet: true })))
    await act(async () => button().click())
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    document.body.replaceChildren()
  })

  it('goes back to the button after a pick', async () => {
    const item = host.querySelector<HTMLButtonElement>('.more-menu__item')!
    expect(document.activeElement).toBe(item)
    await act(async () => item.click())
    expect(document.activeElement).toBe(button())
  })

  it('stays where the user has put it', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    await act(async () => {
      field.focus()
      field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(host.querySelector('.more-menu__item')).toBeNull()
    expect(document.activeElement).toBe(field)
  })
})
