// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChainBlock } from '../state.js'
import { useChainDrag, type ChainDrag } from './useChainDrag.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const ROW = 50
const HEIGHT = 40
let root: Root
let host: HTMLElement
let drag: ChainDrag | null
let drops: string[][]
let scrolled: number

const blockOf = (id: string, extra: Partial<ChainBlock> = {}) =>
  ({ id, open: true, locked: false, current: false, interrupted: false, blockedBy: [], after: [], milestone: null, lamp: 'ahead', ...extra }) as unknown as ChainBlock

function Probe({ blocks }: { blocks: ChainBlock[] }) {
  const listRef = useRef<HTMLDivElement>(null)
  const held = useChainDrag({ listRef, blocks, disabled: false, onDrop: (order) => drops.push(order) })
  drag = held.drag
  return createElement(
    'div',
    { ref: listRef },
    ...blocks.map((block) => createElement('li', { key: block.id, 'data-block': block.id, 'data-movable': held.movable(block) || undefined })),
  )
}

const show = (...blocks: ChainBlock[]) => act(async () => root.render(createElement(Probe, { blocks })))
const rowOf = (id: string) => host.querySelector(`[data-block="${id}"]`)!
const pointer = (type: string, target: EventTarget, y: number) =>
  act(async () => void target.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: y, bubbles: true })))
/** The held card's middle as it is on screen, the page's scroll counted. */
const middle = (id: string) => (rowOf(id) as HTMLElement).offsetTop - scrolled + drag!.offsets.get(id)!.y + HEIGHT / 2

const take = async (id: string, from: number, to: number) => {
  await pointer('pointerdown', rowOf(id), from)
  await pointer('pointermove', window, to)
}

beforeEach(() => {
  drops = []
  drag = null
  scrolled = 0
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('innerHeight', 2000)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const index = (node: HTMLElement) => [...node.parentElement!.children].indexOf(node)
  const size = (name: string, get: (node: HTMLElement) => number) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return get(this)
      },
    })
  const row = (node: HTMLElement) => node.dataset.block !== undefined
  size('offsetTop', (node) => (row(node) ? index(node) * ROW : 0))
  size('offsetLeft', () => 0)
  size('offsetWidth', () => 100)
  size('offsetHeight', (node) => (row(node) ? HEIGHT : node.children.length * ROW))
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const top = this.offsetTop - scrolled
    return { left: 0, top, right: 100, bottom: top + this.offsetHeight, width: 100, height: this.offsetHeight, x: 0, y: top } as DOMRect
  }
  HTMLElement.prototype.getAnimations = () => []
  HTMLElement.prototype.animate = () => ({ id: '', cancel() {} }) as unknown as Animation
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((id) => blockOf(id)) as [ChainBlock, ChainBlock, ChainBlock, ChainBlock]

describe('useChainDrag', () => {
  it('drops a card at the place it is held over', async () => {
    await show(a, b, c)
    await take('A', 20, 70)
    await pointer('pointerup', window, 70)
    expect(drops).toEqual([['B', 'A', 'C']])
  })

  it('keeps the card under the pointer as the page scrolls', async () => {
    await show(a, b, c, d)
    await take('A', 20, 60)
    scrolled = 30
    await act(async () => void window.dispatchEvent(new Event('scroll')))
    expect(middle('A')).toBe(60)
  })

  it('keeps the card under the pointer as a new order comes', async () => {
    await show(a, b, c, d)
    await take('C', 120, 100)
    await show(c, a, b, d)
    expect(middle('C')).toBe(100)
    await pointer('pointerup', window, 100)
    expect(drops).toEqual([['A', 'B', 'C', 'D']])
  })

  it('drops among the rows of the new data, not those it began with', async () => {
    await show(a, b, c)
    await take('A', 20, 70)
    await show(a, b, d, c)
    await pointer('pointerup', window, 70)
    expect(drops).toEqual([['B', 'A', 'D', 'C']])
  })

  it('lets the card go without a drop once its task is gone or taken', async () => {
    await show(a, b, c)
    await take('B', 70, 110)
    await show(a, c)
    expect(drag).toBeNull()
    await pointer('pointerup', window, 110)

    await show(a, b, c)
    await take('B', 70, 110)
    await show(a, blockOf('B', { current: true }), c)
    expect(drag).toBeNull()
    await pointer('pointerup', window, 110)
    expect(drops).toEqual([])
  })

  it('cancels on Escape, keeping the key and the click after it from the page', async () => {
    const pressed = vi.fn()
    document.addEventListener('keydown', pressed)
    const clicked = vi.fn()
    host.addEventListener('click', clicked)
    await show(a, b, c)
    await take('A', 20, 70)
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(drag).toBeNull()
    expect(pressed).not.toHaveBeenCalled()
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
      rowOf('A').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(clicked).not.toHaveBeenCalled()
    expect(drops).toEqual([])
    document.removeEventListener('keydown', pressed)
  })
})
