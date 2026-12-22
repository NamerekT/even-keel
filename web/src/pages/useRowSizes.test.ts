// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STEP_MS } from '../ui/motion.js'
import { rise } from '../ui/slide.js'
import { useRowSizes } from './useRowSizes.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Row {
  id: string
  style?: CSSProperties
  className?: string
  height?: number
  copy?: boolean
  /** The row has an action field. */
  field?: boolean
}

interface Started {
  row: string
  from: Keyframe
  delay: number
  cancelled: boolean
}

let root: Root
let host: HTMLElement
let started: Started[]
let frames: (() => void)[]
let still: boolean
let width: number

interface Page {
  view?: string
  listWidth?: number
  calm?: boolean
  /** What another hook does in the layout step before this one. */
  commit?: () => void
}

function Probe({ view = 'p1', listWidth = 900, calm = false, commit, rows }: Page & { rows: Row[] }) {
  const listRef = useRef<HTMLDivElement>(null)
  // The width comes with the commit, after what was painted is on record.
  useLayoutEffect(() => {
    width = listWidth
    still = calm
    commit?.()
  })
  useRowSizes(listRef, view)
  return createElement(
    'div',
    { ref: listRef },
    rows.map(({ id, style, className = 'block', height = 46, copy, field = false }) =>
      createElement('li', { key: id, className, style, 'data-height': height, ...(copy === true ? { 'data-copy': id } : { 'data-block': id }) }, field && createElement('div', { className: 'block__now' })),
    ),
  )
}

const show = (rows: Row[], page: Page = {}) => act(async () => root.render(createElement(Probe, { ...page, rows })))
/** The browser paints: what the page shows now is what the next change starts from. */
const paint = () => {
  for (const frame of frames.splice(0)) frame()
}
const row = (id: string) => host.querySelector<HTMLElement>(`[data-block="${id}"], [data-copy="${id}"]`)!

beforeEach(() => {
  started = []
  frames = []
  still = false
  width = 900
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.height ?? 0)
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => width })
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const entry: Started = { row: this.dataset.block!, from: frames[0]!, delay: Number(options.delay ?? 0), cancelled: false }
    started.push(entry)
    return {
      id: '',
      playState: 'running',
      addEventListener: () => {},
      cancel: () => (entry.cancelled = true),
      effect: { updateTiming: ({ delay }: { delay: number }) => (entry.delay = delay) },
    } as unknown as Animation
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('useRowSizes', () => {
  it('grows a row from the size it was painted with', async () => {
    await show([{ id: 'A-1', style: { minHeight: '46px' } }])
    paint()
    await show([{ id: 'A-1', style: { minHeight: '64px' } }])
    // A lone keyframe without an offset is the end, not the start.
    expect(started).toMatchObject([{ row: 'A-1', from: { minHeight: '46px', offset: 0 } }])
  })

  it('leaves a row of the same size alone', async () => {
    await show([{ id: 'A-1', style: { minHeight: '46px' } }])
    paint()
    await show([{ id: 'A-1', style: { minHeight: '46px' } }])
    expect(started).toEqual([])
  })

  it('takes the margin of a row brought up over a gone stop for no change of its own', async () => {
    await show([{ id: 'A-1', style: { marginTop: '0px' } }])
    paint()
    // `useStopSlide` comes first in the commit: the painted margin is 0, the one read after the commit is not.
    const page = {
      commit: () => {
        rise(row('A-1'), 36)
        row('A-1').style.marginTop = '36px'
      },
    }
    await show([{ id: 'A-1', style: { marginTop: '0px' } }], page)
    expect(started).toMatchObject([{ from: { marginTop: '36px' } }])
  })

  it('gives the difference of a height no style tells to the bottom margin', async () => {
    await show([{ id: 'A-1', height: 46 }])
    paint()
    await show([{ id: 'A-1', height: 66 }])
    expect(started).toMatchObject([{ row: 'A-1', from: { marginBottom: '-20px' } }])
  })

  it('holds a taken row for its beat, which comes in the second render of the same frame', async () => {
    await show([{ id: 'A-1', style: { minHeight: '46px' } }])
    paint()
    await show([{ id: 'A-1', style: { minHeight: '64px' } }])
    await show([{ id: 'A-1', style: { minHeight: '64px', '--beat-take': `${STEP_MS}ms` } as CSSProperties }])
    expect(started.filter((each) => !each.cancelled)).toMatchObject([{ from: { minHeight: '46px' }, delay: STEP_MS }])
  })

  it.each([
    ['a switch of the view', { view: 'p2' }],
    ['a new width of the list', { listWidth: 500 }],
    ['a page that wants no motion', { calm: true }],
  ])('does not animate %s', async (_, change) => {
    await show([{ id: 'A-1', style: { minHeight: '46px' } }])
    paint()
    await show([{ id: 'A-1', style: { minHeight: '64px' } }], change)
    await show([{ id: 'A-1', style: { minHeight: '64px' } }], change)
    expect(started).toEqual([])
  })

  it('does not animate a row that comes in, and gives it its height to grow to', async () => {
    await show([{ id: 'A-1' }])
    paint()
    await show([{ id: 'A-1' }, { id: 'A-2', height: 58 }])
    await show([{ id: 'A-1' }, { id: 'A-2', height: 58, className: 'block block--enter' }])
    expect(started).toEqual([])
    expect(row('A-2').style.getPropertyValue('--row-height')).toBe('58px')
    paint()
    await show([{ id: 'A-1' }, { id: 'A-2', height: 58 }])
    expect(row('A-2').style.getPropertyValue('--row-height')).toBe('')
  })

  describe('the action field that comes with a row or to it (BTN-2291)', () => {
    const come = (height: number, field: boolean, className = 'block block--enter') => show([{ id: 'A-1' }, { id: 'A-2', height, className, field }])
    const field = () => row('A-2').querySelector<HTMLElement>('.block__now')!.style
    const growing = (playState: string, currentTime: number) => {
      row('A-2').getAnimations = () => [{ animationName: 'block-enter', playState, currentTime, effect: { getComputedTiming: () => ({ endTime: 750 }) } }] as unknown as Animation[]
    }

    it('stands open from the start in the row that brings it, and never opens again', async () => {
      await show([{ id: 'A-1' }])
      paint()
      await come(78, true)
      expect(field().getPropertyValue('--field-open')).toBe('none')
      expect(row('A-2').style.getPropertyValue('--row-height')).toBe('78px')
      await come(78, true, 'block')
      expect(field().getPropertyValue('--field-open')).toBe('none')
    })

    it.each([
      ['opens once the row has grown', 'running', 200, '550ms'],
      ['opens at once in a row that has grown already', 'finished', 750, '0ms'],
    ])('%s when it comes later, and its wait stays as it was', async (_, playState, currentTime, delay) => {
      await show([{ id: 'A-1' }])
      paint()
      await come(46, false)
      growing(playState, currentTime)
      await come(46, true)
      expect(field().getPropertyValue('--field-delay')).toBe(delay)
      expect(field().getPropertyValue('--field-open')).toBe('')
      growing('running', 500)
      await come(78, true)
      expect(field().getPropertyValue('--field-delay')).toBe(delay)
    })

    it.each([
      ['a row at rest', 'block', undefined],
      ['a row that has grown', 'block block--enter', 'finished'],
      ['a row still growing', 'block block--enter', 'running'],
    ])('opens from the height of the line it replaces: %s', async (_, className, playState) => {
      await show([{ id: 'A-1' }])
      paint()
      await come(108, false, className)
      if (playState !== undefined) growing(playState, 200)
      paint()
      // The line "starting" under the title of a narrow row is gone, the field not open yet.
      await come(80, true, className)
      expect(field().getPropertyValue('--field-from')).toBe('28px')
      paint()
      await come(116, true, className)
      expect(field().getPropertyValue('--field-from')).toBe('28px')
    })

    it('opens from nothing where no line gave way to it', async () => {
      await show([{ id: 'A-1' }, { id: 'A-2', height: 46 }])
      paint()
      await show([{ id: 'A-1' }, { id: 'A-2', height: 64, field: true }])
      expect(field().getPropertyValue('--field-from')).toBe('0px')
    })
  })

  it('gives the copy of a row that left the height the row was painted with', async () => {
    await show([{ id: 'A-1', height: 64 }, { id: 'A-2' }])
    paint()
    await show([{ id: 'A-2' }])
    await show([{ id: 'A-1', copy: true, height: 46 }, { id: 'A-2' }])
    expect(row('A-1').style.getPropertyValue('--row-height')).toBe('64px')
  })
})
