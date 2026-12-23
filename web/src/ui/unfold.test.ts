// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FoldBody } from './Fold.js'
import { unfoldingOf, useLateContent, wayOf } from './unfold.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const VIEW = 500
const LINE = 30

describe('wayOf', () => {
  const view = { top: 0, bottom: VIEW }

  it('leaves a block that fits where it is', () => {
    expect(wayOf({ top: 100, bottom: 400 }, view)).toBe(0)
  })

  it('goes as far as the end of a block that fits into the view', () => {
    expect(wayOf({ top: 400, bottom: 620 }, view)).toBe(120)
  })

  it('stops with the start of a longer block at the top', () => {
    expect(wayOf({ top: 400, bottom: 2000 }, view)).toBe(400)
  })

  it('stays when the start is above the view already', () => {
    expect(wayOf({ top: -50, bottom: 2000 }, view)).toBe(0)
  })
})

/** A box of `VIEW` px with a line at `at`, its body and 300 px of other content; the test lays it out as a browser would. */
interface Page {
  at: number
  below: boolean
  preview: number
  full: number
  /** How tall the body is now. */
  height: number
  /** How tall its clip says it is, when that is not the body's height. */
  clip?: number
  growing: boolean
}

let page: Page
let root: Root
let host: HTMLDivElement
let frames: Map<number, FrameRequestCallback>
let lastFrame = 0
let arrive: () => void

const total = () => page.at + LINE + page.height + 300
const button = () => host.querySelector('button')!
const body = () => host.querySelector<HTMLElement>('#fold')!

function Late() {
  const [waiting, setWaiting] = useState(true)
  arrive = () => setWaiting(false)
  useLateContent(waiting)
  return 'text'
}

function Block() {
  const [open, setOpen] = useState(false)
  const toggle = createElement('button', { key: 'line', type: 'button', 'aria-controls': 'fold', 'aria-expanded': open, onClick: () => {
    if (!open) page.growing = true
    setOpen(!open)
  } }, open ? null : createElement('span', null, 'start'))
  const fold = createElement(FoldBody, { key: 'fold', open, id: 'fold', preview: page.preview > 0, children: () => createElement(Late) })
  return createElement('div', null, page.below ? [fold, toggle] : [toggle, fold])
}

/** Lays the body out at `height` and runs the frames due. */
async function grow(height: number, over = false) {
  page.height = height
  if (over) page.growing = false
  const due = [...frames.keys()]
  await act(async () => {
    for (const id of due) {
      const each = frames.get(id)
      frames.delete(id)
      each?.(0)
    }
  })
}

async function start(given: Partial<Page>, scrollTop: number) {
  page = { at: 400, below: false, preview: 0, full: 0, height: given.preview ?? 0, growing: false, ...given }
  await act(async () => root.render(createElement(Block)))
  host.scrollTop = scrollTop
}

const press = () => act(async () => button().click())

beforeEach(() => {
  frames = new Map()
  host = document.createElement('div')
  host.style.overflowY = 'auto'
  document.body.append(host)
  root = createRoot(host)
  let top = 0
  Object.defineProperty(host, 'clientHeight', { get: () => VIEW })
  Object.defineProperty(host, 'scrollTop', {
    get: () => (top = Math.max(0, Math.min(top, total() - VIEW))),
    set: (value: number) => (top = Math.max(0, Math.min(value, total() - VIEW))),
  })
  vi.stubGlobal('requestAnimationFrame', (each: FrameRequestCallback) => {
    frames.set(++lastFrame, each)
    return lastFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  Object.assign(HTMLElement.prototype, { getAnimations: () => [] })
  vi.spyOn(HTMLElement.prototype, 'getAnimations').mockImplementation(() => (page.growing ? [{ finished: new Promise(() => {}) } as unknown as Animation] : []))
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => page.full)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const line = page.below ? page.at + page.height : page.at
    const text = page.below ? page.at : page.at + LINE
    const [top, height] = this === host ? [host.scrollTop, VIEW] : this.id === 'fold' ? [text, page.height] : [line, LINE]
    return { top: top - host.scrollTop, bottom: top - host.scrollTop + height, height } as DOMRect
  })
  // The clip shows what the body has room for.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => page.clip ?? page.height)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

const startOnView = () => (page.below ? body() : button()).getBoundingClientRect().top

describe('a fold opened by its line (BTN-2322)', () => {
  it('moves nothing when the block fits', async () => {
    await start({ at: 100, full: 200 }, 0)
    await press()
    await grow(200, true)
    expect(host.scrollTop).toBe(0)
  })

  it('goes along with the body until its end shows', async () => {
    await start({ at: 400, full: 200 }, 0)
    await press()
    await grow(100)
    expect(host.scrollTop).toBe(65)
    await grow(200, true)
    expect(host.scrollTop).toBe(130)
    expect(body().getBoundingClientRect().bottom).toBe(VIEW)
  })

  it('goes no further than the end when the clip lags behind the body: Safari after a quick press', async () => {
    await start({ full: 200 }, 0)
    await press()
    page.clip = 40
    await grow(190)
    delete page.clip
    await grow(200, true)
    expect(host.scrollTop).toBe(130)
  })

  it('takes a long body to its start in one movement, not in its first frames', async () => {
    await start({ at: 400, full: 4000 }, 0)
    await press()
    await grow(2000)
    expect(host.scrollTop).toBe(200)
    await grow(4000, true)
    expect(startOnView()).toBe(0)
  })

  it('keeps the start of a text whose toggle stands under it', async () => {
    await start({ at: 300, below: true, preview: 100, full: 3000 }, 0)
    await press()
    await grow(1500)
    await grow(3000, true)
    expect(startOnView()).toBe(0)
  })

  it('stays when the text began above the view', async () => {
    await start({ at: 300, below: true, preview: 400, full: 3000 }, 350)
    await press()
    await grow(1500)
    await grow(3000, true)
    expect(host.scrollTop).toBe(350)
  })

  it('needs no focus on the toggle: Safari gives none to a pressed button', async () => {
    await start({ at: 400, full: 200 }, 0)
    expect(document.activeElement).not.toBe(button())
    await press()
    await grow(200, true)
    expect(host.scrollTop).toBe(130)
  })

  it('goes when the pressed words leave the line as it opens', async () => {
    await start({ full: 200 }, 0)
    await act(async () => button().querySelector('span')!.click())
    await grow(200, true)
    expect(host.scrollTop).toBe(130)
  })

  it('goes on once when the content comes later', async () => {
    await start({ at: 400, full: 50 }, 0)
    await press()
    await grow(50, true)
    expect(host.scrollTop).toBe(0)
    page.height = 300
    await act(async () => arrive())
    expect(host.scrollTop).toBe(230)
    page.height = 500
    await grow(500)
    expect(host.scrollTop).toBe(230)
  })

  it('goes along with a glide that shrinks the block, not in one step', async () => {
    await start({ at: 400, full: 140 }, 0)
    await press()
    await grow(140, true)
    host.scrollTop = 0
    const glide = body().appendChild(document.createElement('div'))
    glide.dataset.gliding = ''
    glide.style.height = '100px'
    Object.defineProperty(glide, 'offsetHeight', { get: () => page.height })
    unfoldingOf(body(), button()).follow()
    expect(host.scrollTop).toBe(0)
    await grow(120)
    expect(host.scrollTop).toBe(15)
    await grow(100)
    expect(host.scrollTop).toBe(30)
  })

  it('leaves the feed to a reader who scrolled before the content came', async () => {
    await start({ at: 400, full: 50 }, 0)
    await press()
    await grow(50, true)
    host.scrollTop = 40
    page.height = 300
    await act(async () => arrive())
    expect(host.scrollTop).toBe(40)
  })

  it('lets go at the reader’s scroll midway', async () => {
    await start({ at: 400, full: 4000 }, 0)
    await press()
    await grow(1000)
    host.dispatchEvent(new Event('wheel'))
    const place = host.scrollTop
    await grow(4000, true)
    expect(host.scrollTop).toBe(place)
  })

  it('keeps the pressed toggle in place while the text over it closes', async () => {
    await start({ at: 300, below: true, preview: 100, full: 900 }, 0)
    await press()
    await grow(900, true)
    host.scrollTop = 900
    const place = button().getBoundingClientRect().top
    page.growing = true
    await press()
    for (const height of [600, 300, 100]) {
      await grow(height)
      expect(button().getBoundingClientRect().top).toBe(place)
    }
  })
})

describe('quick presses one after another (BTN-2322)', () => {
  const isOpen = () => body().classList.contains('ui-fold__body--open')

  it.each([
    ['its line above', { at: 400, full: 4000 }],
    ['its toggle under the text', { at: 300, below: true, preview: 100, full: 4000 }],
  ])('goes on from where the last movement stopped and keeps the start in view, %s', async (_name, given) => {
    await start(given, 0)
    const low = (given as Partial<Page>).preview ?? 0
    await press()
    await grow(1200)
    const midway = host.scrollTop
    expect(midway).toBeGreaterThan(0)
    await press()
    expect(host.scrollTop).toBe(midway)
    await grow(800)
    const back = host.scrollTop
    await press()
    expect(host.scrollTop).toBe(back)
    await grow(2500)
    await grow(4000, true)
    expect(isOpen()).toBe(true)
    expect(startOnView()).toBe(0)
    page.growing = true
    await press()
    await grow(2000)
    await grow(low, true)
    expect(isOpen()).toBe(false)
    expect(startOnView()).toBeGreaterThanOrEqual(0)
    expect(startOnView()).toBeLessThan(VIEW)
  })

  it('drops the scroll of an opening the next press closes', async () => {
    await start({ at: 400, full: 4000 }, 0)
    await press()
    await grow(1000)
    const place = host.scrollTop
    await press()
    for (const height of [700, 300, 200]) await grow(height)
    expect(host.scrollTop).toBe(place)
  })

  it('moves nothing when the content comes while the block closes', async () => {
    await start({ at: 400, full: 300 }, 0)
    await press()
    await grow(50)
    await press()
    const place = host.scrollTop
    await act(async () => arrive())
    await grow(20)
    expect(host.scrollTop).toBe(place)
  })
})
