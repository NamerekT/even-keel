// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeedEnd } from './FeedEnd.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
const pressed = vi.fn()

const button = () => host.querySelector<HTMLButtonElement>('.feed-end__button')!
const lift = (pointerType: string, under: Element | null) => {
  document.elementFromPoint = () => under
  return act(async () => button().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType })))
}
const click = () => act(async () => button().click())

beforeEach(async () => {
  pressed.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(FeedEnd, { shown: true, news: false, onPress: pressed })))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('the button to the feed\'s end', () => {
  it('acts as the finger lifts: over a feed still flying Chrome gives no click', async () => {
    await lift('touch', button())
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  it('acts once when the click comes after the finger, and again on the next press', async () => {
    await lift('touch', button())
    await click()
    expect(pressed).toHaveBeenCalledTimes(1)
    await lift('touch', button())
    expect(pressed).toHaveBeenCalledTimes(2)
  })

  it('does nothing when the finger left the button', async () => {
    await lift('touch', document.body)
    expect(pressed).not.toHaveBeenCalled()
  })

  it('waits for the click of a mouse and of the keyboard', async () => {
    await lift('mouse', button())
    expect(pressed).not.toHaveBeenCalled()
    await click()
    expect(pressed).toHaveBeenCalledTimes(1)
  })
})
