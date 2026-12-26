// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePlaceGlide } from './usePlaceGlide.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const ROW = 100
interface Run {
  element: HTMLElement
  id: string
  playState: string
  frames: Keyframe[]
  options: KeyframeAnimationOptions
}
let root: Root
let runs: Run[]
let still: boolean

function Probe({ order, raise }: { order: string[]; raise?: string }) {
  const ref = useRef<HTMLUListElement>(null)
  usePlaceGlide(ref, '', raise)
  return createElement('ul', { ref }, ...order.map((id) => createElement('li', { key: id, 'data-place': id }, createElement('b', { className: 'card' }))))
}

const show = (order: string, raise?: string) => act(async () => root.render(createElement(Probe, { order: order.split(' '), raise })))
const live = () => runs.filter((run) => run.playState === 'running')
const glides = () => live().filter((run) => run.element.dataset.place !== undefined)
const shades = () => live().filter((run) => run.element.className === 'card')
const placeOf = (run: Run) => run.element.dataset.place ?? run.element.parentElement!.dataset.place
const layers = () => Object.fromEntries(glides().map((run) => [placeOf(run), run.frames[0]!.zIndex]))

beforeEach(() => {
  runs = []
  still = false
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  // A running glide stands at its start, and shows in the box as in a browser.
  const translate = (element: Element) => String(glides().find((run) => run.element === element)?.frames[0]!.translate ?? 'none')
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => ({ translate: translate(element), boxShadow: 'none' }) as CSSStyleDeclaration)
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const row = this.dataset.place === undefined ? 0 : [...this.parentElement!.children].indexOf(this) * ROW
    return { left: 0, top: row + (Number.parseFloat(translate(this).split(' ')[1] ?? '0') || 0) } as DOMRect
  }
  HTMLElement.prototype.getAnimations = function (this: HTMLElement) {
    return live().filter((run) => run.element === this) as unknown as Animation[]
  }
  HTMLElement.prototype.animate = function (this: HTMLElement, frames, options) {
    const run = { element: this, id: '', playState: 'running', frames: frames as Keyframe[], options: options as KeyframeAnimationOptions, cancel: () => void (run.playState = 'idle') }
    runs.push(run)
    return run as unknown as Animation
  }
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('usePlaceGlide', () => {
  it('glides a list without raised cards in 150 ms, the card going up over the others, with no shadow', async () => {
    await show('a b c')
    await show('c a b')
    expect(layers()).toEqual({ c: 2, a: 1, b: 1 })
    expect(glides().map((run) => run.options.duration)).toEqual([150, 150, 150])
    expect(shades()).toEqual([])
  })

  it('raises the chats by the longest way, one time for all, a shadow under the one going up (BTN-2271)', async () => {
    await show('a b c', '.card')
    await show('c a b', '.card')
    expect(glides().map((run) => run.options.duration)).toEqual([240, 240, 240])
    expect(shades().map(placeOf)).toEqual(['c'])
    expect(shades()[0]!.options.duration).toBe(240)
  })

  it('lays the one that ends higher over the other when two go up at once', async () => {
    await show('a b c d', '.card')
    await show('d c a b', '.card')
    expect(layers()).toEqual({ d: 100, c: 99, a: 1, b: 1 })
  })

  it('raises the two that went up, not the one they passed, when it moved the farthest', async () => {
    await show('a b c', '.card')
    await show('b c a', '.card')
    expect(layers()).toEqual({ b: 100, c: 99, a: 1 })
    expect(shades().map(placeOf).sort()).toEqual(['b', 'c'])
  })

  it('keeps a card still going up over those it passes when another overtakes it', async () => {
    await show('a b c d', '.card')
    await show('c a b d', '.card')
    await show('d c a b', '.card')
    expect(layers()).toMatchObject({ d: 100, c: 99, a: 1, b: 1 })
    expect(shades().map(placeOf).sort()).toEqual(['c', 'd'])
  })

  it.each([['the chats', '.card'], ['a list without raised cards', undefined]])('stops the glide of a card that a new order finds in its place: %s', async (_, raise) => {
    await show('a b c', raise)
    await show('c a b', raise)
    await show('a b c', raise)
    expect(glides()).toEqual([])
  })

  it('puts the cards in place at once with reduced motion', async () => {
    still = true
    await show('a b', '.card')
    await show('b a', '.card')
    expect(live()).toEqual([])
  })
})
