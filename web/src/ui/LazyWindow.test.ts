// @vitest-environment happy-dom
import { act, createElement, useEffect, useRef, type FunctionComponent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chunkOf, type Chunk } from './chunk.js'
import { LazyWindow } from './LazyWindow.js'

let root: Root
const onClose = vi.fn()

/** A window as the page's own are: a dialog opened by its passive effect. */
const Card: FunctionComponent = () => {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return createElement('dialog', { ref: dialog, className: 'card' }, 'the card')
}

const appearance = { animationName: 'appear', currentTime: 0 as number | null }
const glide = { transitionProperty: 'height', currentTime: 0 }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['performance'] })
  appearance.currentTime = 0
  glide.currentTime = 0
  Object.assign(HTMLElement.prototype, { getAnimations: () => [appearance, glide] })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  await act(async () => root.unmount())
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  document.body.innerHTML = ''
  onClose.mockClear()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const open = () => [...document.querySelectorAll('dialog[open]')].map((dialog) => dialog.classList.item(0))
const page = (chunk: Chunk<FunctionComponent>) =>
  createElement(LazyWindow<FunctionComponent>, { chunk, size: 'card', label: 'Loading', onClose, children: (Window) => createElement(Window) })

function slowChunk() {
  let arrive!: (window: FunctionComponent) => void
  const chunk = chunkOf(() => new Promise<FunctionComponent>((resolve) => (arrive = resolve)))
  return { chunk, arrive: () => arrive(Card) }
}

describe('a window whose chunk is in', () => {
  it('opens in the first render, with no placeholder and its own appearance', async () => {
    const chunk = chunkOf(async () => Card)
    await chunk.load()
    const shown: string[] = []
    const showModal = HTMLDialogElement.prototype.showModal
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
      shown.push(this.className)
      showModal.call(this)
    })
    await act(async () => root.render(page(chunk)))
    expect(shown).toEqual(['card'])
    expect(appearance.currentTime).toBe(0)
  })
})

describe('a window whose chunk is on its way', () => {
  it('gets the placeholder at once, and takes its place with no moment between and no second appearance', async () => {
    const { chunk, arrive } = slowChunk()
    await act(async () => root.render(page(chunk)))
    expect(open()).toEqual(['chunk-wait'])

    // What a frame painted right after the placeholder's end would show.
    const after: (string | null)[][] = []
    const close = HTMLDialogElement.prototype.close
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) {
      close.call(this)
      queueMicrotask(() => after.push(open()))
    })
    vi.advanceTimersByTime(900)
    await act(async () => arrive())
    expect(after).toEqual([['card']])
    expect(open()).toEqual(['card'])
    expect(appearance.currentTime).toBe(900)
    expect(glide.currentTime, 'a transition is no appearance').toBe(0)
  })

  it('goes on with an appearance the placeholder has not finished', async () => {
    const { chunk, arrive } = slowChunk()
    await act(async () => root.render(page(chunk)))
    vi.advanceTimersByTime(60)
    await act(async () => arrive())
    expect(appearance.currentTime).toBe(60)
  })

  it('stays closed when it was closed before the chunk came', async () => {
    const { chunk, arrive } = slowChunk()
    onClose.mockImplementation(() => root.render(null))
    await act(async () => root.render(page(chunk)))
    await act(async () => document.querySelector<HTMLButtonElement>('.chunk-wait .panel__close')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => arrive())
    expect(open()).toEqual([])
  })
})

describe('chunkOf', () => {
  it('fetches once and keeps the chunk, and fetches again after a failure', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('window')
    const chunk = chunkOf(load)
    await expect(chunk.load()).rejects.toThrow('offline')
    expect(chunk.ready()).toBeNull()
    await Promise.all([chunk.load(), chunk.load()])
    await chunk.load()
    expect(chunk.ready()).toBe('window')
    expect(load).toHaveBeenCalledTimes(2)
  })
})
