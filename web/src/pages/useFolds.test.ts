// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STEP_MS } from '../ui/motion.js'
import { useArchiveFold, useGhostSections, useMilestoneFold, useMoreRows } from './useFolds.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Started {
  node: HTMLElement
  frames: Keyframe[]
  options: KeyframeAnimationOptions
  cancelled: boolean
}

let root: Root
let host: HTMLElement
let started: Started[]
let still: boolean
let heights: Record<string, number>

beforeEach(() => {
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  started = []
  still = false
  heights = {}
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return heights[this.id] ?? 20
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const entry: Started = { node: this, frames, options, cancelled: false }
    started.push(entry)
    return { cancel: () => (entry.cancelled = true), addEventListener: () => {} } as unknown as Animation
  } as unknown as HTMLElement['animate']
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const press = (id: string) => act(async () => document.getElementById(id)!.click())
const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const margins = (name: 'marginTop' | 'marginBottom') => started.map(({ node, frames }) => `${node.id} ${String(frames[0]![name])} ${String(frames[1]![name])}`)

describe('useGhostSections', () => {
  type State = 'none' | 'ghost' | 'gone' | 'open'
  const CLASSES = { ghost: ' chain__section--ghost', gone: ' chain__section--ghost chain__section--gone', open: '' }
  function Landing({ state, add }: { state: State; add: boolean }) {
    const listRef = useRef<HTMLDivElement>(null)
    useGhostSections(listRef)
    return createElement(
      'div',
      { ref: listRef },
      state !== 'none' && createElement('section', { id: 'section', className: `chain__section${CLASSES[state]}` }, add && createElement('div', { id: 'add', className: 'chain__add' })),
    )
  }
  const show = (state: State | boolean, add = false) => act(async () => root.render(createElement(Landing, { state: state === true ? 'ghost' : state === false ? 'open' : state, add })))

  it('slides open a milestone that came for the ghost', async () => {
    heights.section = 159
    await show('none')
    await show('ghost')
    await show('ghost')
    expect(margins('marginBottom')).toEqual(['section -177px 0px'])
  })

  it('slides it shut as the ghost goes, and open again when the ghost is back before the end', async () => {
    heights.section = 159
    await show('ghost')
    started = []
    await show('gone')
    await show('gone')
    expect(margins('marginBottom')).toEqual(['section 0px -177px'])
    started = []
    await show('ghost')
    expect(margins('marginBottom')).toEqual(['section 0px 0px'])
  })

  it('uncovers the add row as the task takes the place of its ghost', async () => {
    heights.add = 34
    await show(true, false)
    started = []
    await show(false, true)
    expect(margins('marginBottom')).toEqual(['add -42px 0px'])
  })

  it('leaves the add row of a section that was open without a ghost', async () => {
    await show(false, false)
    await show(false, true)
    expect(started).toEqual([])
  })
})

describe('useArchiveFold', () => {
  function Archive({ rows, bump }: { rows: number; bump?: number }) {
    const [shown, setShown] = useState(0)
    const count = shown === 0 ? 0 : shown + rows
    const fold = useArchiveFold({ shown: count, last: count === 0 ? undefined : `t${rows}`, bump, onOpen: () => setShown(16), onMore: () => setShown(32), onFold: () => setShown(0) })
    return createElement(
      'section',
      null,
      createElement('button', { id: 'toggle', 'data-folding': fold.folding, onClick: count > 0 && !fold.folding ? fold.fold : fold.open }),
      createElement('button', { id: 'more', onClick: fold.more }),
      count > 0 && createElement('ol', { id: 'rows', ref: fold.listRef }),
    )
  }
  const show = (props: { rows: number; bump?: number }) => act(async () => root.render(createElement(Archive, props)))
  const folding = () => document.getElementById('toggle')!.dataset.folding

  it('slides the rows out from under the line, the gap over them with them', async () => {
    await show({ rows: 0 })
    heights.rows = 400
    await press('toggle')
    expect(margins('marginTop')).toEqual(['rows -406px 0px'])
  })

  it('keeps the rows till they have slid shut', async () => {
    await show({ rows: 0 })
    heights.rows = 400
    await press('toggle')
    started = []
    await press('toggle')
    expect(margins('marginTop')).toEqual(['rows 0px -406px'])
    expect(folding()).toBe('true')
    await pass(STEP_MS)
    expect(document.getElementById('rows')).toBeNull()
    expect(folding()).toBe('false')
  })

  it('opens again when pressed while it folds', async () => {
    await show({ rows: 0 })
    heights.rows = 400
    await press('toggle')
    await press('toggle')
    await press('toggle')
    await pass(STEP_MS * 2)
    expect(document.getElementById('rows')).not.toBeNull()
    expect(margins('marginTop').at(-1)).toBe('rows 0px 0px')
  })

  it('slides an older page in by its own height', async () => {
    await show({ rows: 0 })
    heights.rows = 400
    await press('toggle')
    started = []
    heights.rows = 800
    await press('more')
    expect(margins('marginTop')).toEqual(['rows -400px 0px'])
  })

  it('lets a task that closes in with an open archive on the beat it leaves the chain on', async () => {
    await show({ rows: 0 })
    heights.rows = 400
    await press('toggle')
    started = []
    heights.rows = 425
    await show({ rows: 1, bump: 300 })
    expect(margins('marginBottom')).toEqual(['rows -25px 0px'])
    expect(started[0]!.options.delay).toBe(300)
  })

  it('folds at once under reduced motion', async () => {
    still = true
    await show({ rows: 0 })
    await press('toggle')
    await press('toggle')
    expect(started).toEqual([])
    expect(document.getElementById('rows')).toBeNull()
  })
})

describe('useMilestoneFold', () => {
  function Chain({ view = 'p1' }: { view?: string }) {
    const listRef = useRef<HTMLDivElement>(null)
    const [count, setCount] = useState(1)
    const fold = useMilestoneFold({ listRef, view, sections: count, onReveal: () => setCount(count + 1), onFold: (index) => setCount(index) })
    return createElement(
      'div',
      { 'data-folding': fold.folding ?? 'none', id: 'chain' },
      createElement(
        'div',
        { ref: listRef },
        Array.from({ length: count }, (_, index) =>
          createElement(
            'section',
            { key: index, id: `s${index}`, className: 'chain__section' },
            createElement('button', { id: `b${index}`, className: 'chain__toggle', onClick: () => (fold.folding === index ? fold.unfold() : fold.fold(index)) }),
            createElement('ol', { id: `o${index}`, className: 'chain__blocks' }),
          ),
        ),
      ),
      count < 4 && createElement('h2', { id: 'next', className: 'chain__milestone--hidden' }, createElement('button', { id: 'reveal', onClick: fold.reveal })),
    )
  }
  const show = (view?: string) => act(async () => root.render(createElement(Chain, { view })))
  const count = () => document.querySelectorAll('section').length
  beforeEach(() => {
    heights = { o1: 100, o2: 100, s2: 128, next: 17 }
  })

  it('opens the rows under the pressed line and lets the next line come after them', async () => {
    await show()
    await press('reveal')
    expect(margins('marginBottom')).toEqual(['s1 undefined undefined', 'o1 -108px 0px', 'next -33px 0px'])
    expect(margins('marginTop')[0]).toBe('s1 -2px 0px')
  })

  it('leaves the focus on the pressed milestone', async () => {
    await show()
    document.getElementById('reveal')!.focus()
    await press('reveal')
    expect(document.activeElement?.id).toBe('b1')
  })

  it('slides the pressed milestone, those after it and the next line shut before they go', async () => {
    await show()
    await press('reveal')
    await press('reveal')
    started = []
    await press('b1')
    expect(margins('marginBottom')).toEqual(['s1 undefined undefined', 'o1 0px -108px', 's2 0px -146px', 'next 0px -33px'])
    expect(count()).toBe(3)
    await pass(STEP_MS)
    expect(count()).toBe(1)
    expect(document.getElementById('chain')!.dataset.folding).toBe('none')
    // The next line is the same element with another milestone's name: nothing may hold it folded.
    expect(started.every(({ cancelled }) => cancelled)).toBe(true)
  })

  it('opens again when pressed while it folds', async () => {
    await show()
    await press('reveal')
    await press('b1')
    await press('b1')
    await pass(STEP_MS * 2)
    expect(count()).toBe(2)
  })

  it('drops a fold of the view left', async () => {
    await show()
    await press('reveal')
    await press('b1')
    await show('p2')
    await pass(STEP_MS * 2)
    expect(count()).toBe(2)
    expect(document.getElementById('chain')!.dataset.folding).toBe('none')
  })
})

describe('useMoreRows', () => {
  const ROW = 20
  /** Five rows, two a page, and what stands under them: the button is a row of the list too. */
  function Rows({ page = 2, under = true }: { page?: number; under?: boolean }) {
    const [shown, setShown] = useState(1)
    const more = useMoreRows()
    const press = (event: { currentTarget: HTMLElement }) => {
      more.press(event.currentTarget)
      setShown(Math.min(5, shown + page))
    }
    return createElement(
      'ol',
      { id: 'rows' },
      Array.from({ length: shown }, (_, index) => createElement('li', { key: index, id: `r${index}` })),
      shown < 5 && createElement('li', { key: 'more', id: 'item' }, createElement('button', { id: 'more', onClick: press })),
      under && createElement('li', { key: 'under', id: 'under' }),
    )
  }
  const show = (props: { page?: number; under?: boolean } = {}) => act(async () => root.render(createElement(Rows, props)))
  const clips = () => started.filter(({ frames }) => frames[0]!.clipPath !== undefined).map(({ node, frames }) => `${node.id} ${frames.map(({ clipPath }) => /(-?\d+)px\)$/.exec(String(clipPath))![1]).join(' ')}`)
  /** How far a move in progress still holds its node over its place. */
  let held: number

  beforeEach(() => {
    held = 0
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return [...this.parentElement!.children].indexOf(this) * ROW - (this.id === 'item' ? held : 0)
    })
  })

  it('moves the button down from where it was and uncovers the rows over it', async () => {
    await show()
    await press('more')
    expect(margins('marginTop')[0]).toBe('item -40px 0px')
    // The rows took the button's old place: the first is cut by its own height, the second by both.
    expect(clips()).toEqual(['r1 20 -20', 'r2 40 0'])
  })

  it('lets what stands under the rows come down when the button has gone', async () => {
    await show({ page: 4 })
    await press('more')
    expect(margins('marginTop')[0]).toBe('under -60px 0px')
    expect(document.getElementById('more')).toBeNull()
  })

  it('takes the list itself when nothing stands under the last rows', async () => {
    heights.rows = ROW * 2
    await show({ page: 4, under: false })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'rows' ? this.children.length * ROW : ROW
    })
    await press('more')
    expect(margins('marginBottom')[0]).toBe('rows -60px 0px')
  })

  it('goes on from where the button is when pressed while it moves', async () => {
    await show({ page: 1 })
    await press('more')
    const first = [...started]
    started = []
    held = 10
    const button = document.getElementById('more')!
    // The press reads the painted place, the commit the resting one: the old move is over by then.
    button.addEventListener('click', () => queueMicrotask(() => (held = 0)), { once: true })
    await press('more')
    expect(first.every(({ cancelled }) => cancelled)).toBe(true)
    expect(margins('marginTop')[0]).toBe('item -30px 0px')
  })

  it('stands still under reduced motion and without a press', async () => {
    await show()
    await show()
    expect(started).toEqual([])
    still = true
    await press('more')
    expect(started).toEqual([])
  })
})
