// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inShownOrder, useHeldOrder } from './heldOrder.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const items = (ids: string, note = '') => ids.split(' ').filter((id) => id !== '').map((id) => ({ id, note }))
const idsOf = (list: readonly { id: string }[]) => list.map((each) => each.id).join(' ')

describe('inShownOrder', () => {
  it('keeps the places on screen and takes the new content', () => {
    expect(inShownOrder(['a', 'b', 'c'], items('c a b', 'new'))).toEqual(items('a b c', 'new'))
  })

  it('drops what is gone and puts what came after its neighbour in the new order', () => {
    expect(idsOf(inShownOrder(['a', 'b', 'c'], items('c x a')))).toBe('a c x')
    expect(idsOf(inShownOrder(['a', 'b'], items('x y b a')))).toBe('x y a b')
    expect(idsOf(inShownOrder([], items('b a')))).toBe('b a')
  })
})

describe('the order held under the pointer (BTN-2271)', () => {
  let root: Root
  let host: HTMLElement
  let wanted: { id: string; note: string }[]

  function Probe() {
    const ref = useRef<HTMLUListElement>(null)
    const shown = useHeldOrder(ref, wanted)
    return createElement('div', { className: 'scroller' }, createElement('ul', { ref }, ...shown.map((each) => createElement('li', { key: each.id, id: each.id }, each.note))), createElement('p'))
  }

  const show = (ids: string, note = '') => {
    wanted = items(ids, note)
    return act(async () => root.render(createElement(Probe)))
  }
  const order = () => idsOf([...host.querySelectorAll('li')])
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const card = (id: string) => host.querySelector(`#${id}`)!
  const pointer = (type: string, target: EventTarget, at = 0, pointerType = 'mouse') => {
    const event = new Event(type, { bubbles: true })
    Object.assign(event, { pointerType, clientX: at, clientY: at })
    target.dispatchEvent(event)
  }
  const touch = (type: string, target: EventTarget, touches: Element[]) => {
    const event = new Event(type, { bubbles: true })
    Object.defineProperty(event, 'touches', { value: touches.map((each) => ({ target: each })) })
    target.dispatchEvent(event)
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await show('a b c')
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
  })

  it('changes at once with nothing over the list', async () => {
    await show('c a b')
    expect(order()).toBe('c a b')
  })

  it('waits 600 ms after the last move of the mouse, the content fresh', async () => {
    pointer('pointermove', card('a'), 1)
    await pass(400)
    pointer('pointermove', card('b'), 2)
    await show('c a b', 'new')
    expect(order()).toBe('a b c')
    expect(card('c').textContent).toBe('new')
    await pass(550)
    expect(order()).toBe('a b c')
    await pass(200)
    expect(order()).toBe('c a b')
  })

  it('is not held by a mouse that stands still nor by one elsewhere', async () => {
    pointer('pointermove', card('a'), 1)
    await pass(700)
    // A browser repeats the move of a still mouse when the page under it changes.
    pointer('pointermove', card('b'), 1)
    pointer('pointermove', host.querySelector('p')!, 5)
    await show('c a b')
    expect(order()).toBe('c a b')
  })

  it('waits while a button is down on a card, and 300 ms more', async () => {
    pointer('pointerdown', card('a'))
    await show('c a b')
    await pass(2_000)
    expect(order()).toBe('a b c')
    pointer('pointerup', window)
    await pass(250)
    expect(order()).toBe('a b c')
    await pass(150)
    expect(order()).toBe('c a b')
  })

  it('waits while a finger is on the list, through the scroll it began', async () => {
    pointer('pointerdown', card('a'), 0, 'touch')
    touch('touchstart', card('a'), [card('a')])
    pointer('pointercancel', card('a'), 0, 'touch')
    await show('c a b')
    await pass(2_000)
    expect(order()).toBe('a b c')
    touch('touchend', card('a'), [])
    await pass(250)
    expect(order()).toBe('a b c')
    await pass(150)
    expect(order()).toBe('c a b')
  })

  it('goes on once the card under the finger is gone: its touch ends out of the page', async () => {
    touch('touchstart', card('a'), [card('a')])
    await show('c b')
    await pass(400)
    expect(order()).toBe('c b')
  })

  it('waits 300 ms after a scroll of what the list is in, not of anything else', async () => {
    host.querySelector('.scroller')!.dispatchEvent(new Event('scroll'))
    await show('c a b')
    expect(order()).toBe('a b c')
    await pass(400)
    expect(order()).toBe('c a b')
    host.querySelector('p')!.dispatchEvent(new Event('scroll'))
    await show('a b c')
    expect(order()).toBe('a b c')
  })
})
