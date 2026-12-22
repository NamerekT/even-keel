// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FoldBody, FoldList, FoldPresence, FoldRows, FoldSlot } from './Fold.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement
const scrolled = vi.fn()

function show(open: boolean) {
  return act(async () =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement('button', { type: 'button', 'aria-controls': 'fold' }, 'more'),
        createElement(FoldBody, { open, id: 'fold', preview: true, children: 'a long message' }),
      ),
    ),
  )
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  scrolled.mockClear()
  // The toggle sits above the visible part, as a folded message up a feed pinned to its end.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: -400, bottom: -380, left: 0, right: 0, width: 0, height: 20, x: 0, y: -400, toJSON: () => ({}) })
  HTMLElement.prototype.scrollIntoView = scrolled
  if (!('getAnimations' in HTMLElement.prototype)) Object.assign(HTMLElement.prototype, { getAnimations: () => [] })
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('FoldBody', () => {
  it('does not scroll to the toggle of a preview fold that was never opened (BTN-1372)', async () => {
    await show(false)
    expect(scrolled).not.toHaveBeenCalled()
  })

  it('brings the toggle back into view when an opened fold closes above it', async () => {
    await show(false)
    await show(true)
    await show(false)
    expect(scrolled).toHaveBeenCalledTimes(1)
  })

  it('holds a toggle stuck to the top of its box in place while the body scrolled under it closes', async () => {
    let body = 500
    let done!: () => void
    let frames: FrameRequestCallback[] = []
    const ended = new Promise<void>((resolve) => { done = resolve })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(HTMLElement.prototype, 'getAnimations').mockReturnValue([{ finished: ended } as unknown as Animation])
    host.style.overflowY = 'auto'
    host.scrollTop = 300
    // The toggle stands 100 px down the content, stuck to the top until its body's end pushes it out.
    const top = () => Math.min(Math.max(100 - host.scrollTop, 0), 100 + body - host.scrollTop)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { top: this.tagName === 'BUTTON' ? top() : 0 } as DOMRect
    })
    await show(true)
    frames = []
    await show(false)
    for (body = 400; body >= 0; body -= 100) {
      const due = frames
      frames = []
      for (const each of due) each(0)
      expect(top()).toBe(0)
    }
    body = 0
    await act(async () => done())
    expect(top()).toBe(0)
    expect(host.scrollTop).toBe(100)
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  it('stands at its full height from the first frame when it mounts open (BTN-2127)', () => {
    expect(renderToStaticMarkup(createElement(FoldBody, { open: true, children: 'a call' }))).toContain('ui-fold__body--open')
  })

  it('grows a notice in when it shows up', () => {
    expect(renderToStaticMarkup(createElement(FoldPresence, null, 'a notice'))).not.toContain('ui-fold__body--open')
  })
})

describe('FoldSlot', () => {
  it('stands at once with what is there from the start, and takes the gap back while empty (BTN-2236)', () => {
    expect(renderToStaticMarkup(createElement(FoldSlot, null, 'a notice'))).toContain('ui-fold__body--open')
    const empty = renderToStaticMarkup(createElement(FoldSlot, null, null))
    expect(empty).toContain('ui-fold-slot')
    expect(empty).not.toContain('ui-fold__body--open')
  })
})

describe('FoldList', () => {
  const item = (key: string) => ({ key, children: key })

  it('with `appear={false}` only what comes later grows in (BTN-2236)', async () => {
    expect(renderToStaticMarkup(createElement(FoldList, { items: [item('a')], appear: false }))).toContain('ui-fold__body--open')
    expect(renderToStaticMarkup(createElement(FoldList, { items: [item('a')] }))).not.toContain('ui-fold__body--open')
    // The body reads its height right before it opens: a class without `--open` then is a body growing from nothing.
    const grown: string[] = []
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.className.includes('--open')) grown.push(this.textContent!)
      return 0
    })
    const list = (...keys: string[]) => act(async () => root.render(createElement(FoldList, { items: keys.map(item), appear: false })))
    await list('a')
    expect(grown).toEqual([])
    await list('a', 'b')
    expect(grown).toEqual(['b'])
  })

  it('grows in the first item of a list that was empty', async () => {
    const grown: string[] = []
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.className.includes('--open')) grown.push(this.textContent!)
      return 0
    })
    const list = (...keys: string[]) => act(async () => root.render(createElement(FoldList, { items: keys.map(item), appear: false })))
    await list()
    await list('a')
    expect(grown).toEqual(['a'])
  })
})

describe('FoldRows', () => {
  const rows = (...keys: string[]) => createElement(FoldRows, { items: keys.map((key) => ({ key, children: key })), className: 'names' })

  it('is a list whose only children are its items, and nothing while there are none (BTN-2236)', async () => {
    await act(async () => root.render(rows('a', 'b')))
    const list = host.querySelector('ul.names')!
    expect([...list.children].map((each) => each.tagName)).toEqual(['LI', 'LI'])
    expect(list.textContent).toBe('ab')
    await act(async () => root.render(rows('b')))
    expect(host.querySelector('ul.names')!.textContent).toBe('b')
    await act(async () => root.render(rows()))
    expect(host.querySelector('ul')).toBeNull()
  })
})
