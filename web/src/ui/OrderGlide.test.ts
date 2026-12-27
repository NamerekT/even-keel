// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderGlide } from './OrderGlide.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const ROW = 40
let page: HTMLElement
let root: Root
let still: boolean
let glided: { id: string; frames: Keyframe[] }[]
let cancelled: string[]
let listTop: number

function Probe({ order, rows }: { order: string; rows: string[] }) {
  const list = useRef<HTMLUListElement>(null)
  return createElement(
    'div',
    null,
    createElement('ul', { ref: list }, ...rows.map((id) => createElement('li', { key: id, 'data-glide': id }))),
    createElement(OrderGlide, { list, order }),
  )
}

const show = (rows: string, order = rows) => act(async () => root.render(createElement(Probe, { order, rows: rows.split(' ') })))
const list = () => page.querySelector('ul')!
const starts = () => glided.map(({ id, frames }) => [id, frames[0]!.translate])

beforeEach(() => {
  still = false
  glided = []
  cancelled = []
  listTop = 100
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'UL') return new DOMRect(0, listTop, 100, this.children.length * ROW)
    if (this.tagName === 'LI') return new DOMRect(0, listTop + [...this.parentElement!.children].indexOf(this) * ROW, 100, ROW)
    return new DOMRect(0, 0, 100, 700)
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const id = this.dataset.glide!
    glided.push({ id, frames })
    return { cancel: () => cancelled.push(id) } as unknown as Animation
  } as typeof HTMLElement.prototype.animate
  page = document.createElement('div')
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.restoreAllMocks()
})

describe('OrderGlide', () => {
  it('starts each moved row from the place it stood at before the new order', async () => {
    await show('A B C')
    expect(glided).toEqual([])
    await show('C A B')
    expect(starts()).toEqual([['C', '0 80px'], ['A', '0 -40px'], ['B', '0 -40px']])
  })

  it('counts the places in the list: a list the page moved glides no further than its rows did', async () => {
    await show('A B')
    listTop = 300
    await show('B A')
    expect(starts()).toEqual([['B', '0 40px'], ['A', '0 -40px']])
  })

  it('leaves the rows still while the order named to it is the same, such as in a search', async () => {
    await show('A B C', 'by cost')
    await show('B C', 'by cost')
    expect(glided).toEqual([])
  })

  it('fades in a row that came', async () => {
    await show('A')
    await show('B A')
    expect(glided.map(({ id, frames }) => [id, frames[0]!.opacity])).toEqual([['B', 0], ['A', undefined]])
  })

  it('gives a gliding row the colour behind the list under its own, so that no text shows through it', async () => {
    page.style.backgroundColor = 'rgb(30, 30, 30)'
    document.body.append(page)
    await show('A B')
    list().children[1]!.setAttribute('style', 'background-color: rgba(255, 0, 0, 0.2)')
    await show('B A')
    expect(glided[0]!.frames.map((frame) => frame.backgroundImage)).toEqual(
      Array(2).fill('linear-gradient(rgba(255, 0, 0, 0.2), rgba(255, 0, 0, 0.2)), linear-gradient(rgb(30, 30, 30), rgb(30, 30, 30))'),
    )
  })

  it('ends a glide that still runs before it measures the next one', async () => {
    await show('A B')
    await show('B A')
    await show('A B')
    expect(cancelled.sort()).toEqual(['A', 'B'])
  })

  it('stands at once with reduced motion', async () => {
    still = true
    await show('A B')
    await show('B A')
    expect(glided).toEqual([])
  })

  it.each([false, true])('keeps the page from following a row to its new place, reduced motion: %s', async (reduced) => {
    vi.stubGlobal('requestAnimationFrame', () => 0)
    still = reduced
    await show('A B', 'by cost')
    await show('A', 'by cost')
    expect(list().style.overflowAnchor).toBe('')
    await show('B A', 'by name')
    expect(list().style.overflowAnchor).toBe('none')
  })
})
