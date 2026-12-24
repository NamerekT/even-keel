// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BottomSheet } from './BottomSheet.js'
import { placeAfter } from './sheetHalf.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

/** The whole sheet is 800 px and its half-way place shows 350, so that one stands 450 lower. */
const WHOLE = 800
const HALF = 'translateY(450px)'

interface Run {
  frames: { transform: string }[]
  cancelled: boolean
  onfinish: (() => void) | null
  cancel: () => void
}

let root: Root
let host: HTMLElement
let still = false
let runs: Run[] = []
let fades: { currentTime: number; frames: { opacity: number }[] }[] = []
let peek: number | null
let content: number
const closed = vi.fn()

const sheet = () => host.querySelector<HTMLDialogElement>('dialog')!
const finish = () => act(async () => runs.at(-1)!.onfinish?.())
const refit = () => act(async () => void window.dispatchEvent(new Event('resize')))
const isHalf = () => sheet().style.height === `${peek}px` && sheet().style.transform === '' && sheet().dataset.half === ''
const isWhole = () => sheet().style.height === '' && sheet().style.transform === '' && sheet().dataset.half === undefined

async function finger(type: string, y: number, at: number, others: { clientX: number; clientY: number }[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touches = type === 'touchend' ? others : [{ clientX: 100, clientY: y }, ...others]
  Object.defineProperties(event, { touches: { value: touches }, timeStamp: { value: at } })
  await act(async () => void sheet().querySelector('p')!.dispatchEvent(event))
  return event
}

/** A slow pull by `by` px past the slop, let go after the finger stood still. */
async function pull(by: number) {
  const end = 500 + by + Math.sign(by) * 8
  await finger('touchstart', 500, 0)
  await finger('touchmove', end, 900)
  await finger('touchend', end, 1100)
}

async function flick(by: number) {
  await finger('touchstart', 500, 0)
  await finger('touchmove', 500 + by / 2, 16)
  await finger('touchmove', 500 + by, 32)
  await finger('touchend', 500 + by, 40)
}

beforeEach(async () => {
  still = false
  runs = []
  fades = []
  peek = 350
  content = WHOLE
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(BottomSheet, { title: 'Attach', onClose: closed, peek: () => peek, children: createElement('p', null, 'Rows') })))
  Object.defineProperty(sheet(), 'offsetHeight', { get: () => (sheet().style.height === '' ? content : Number.parseFloat(sheet().style.height)) })
  Object.defineProperty(sheet().firstElementChild, 'offsetHeight', { get: () => content })
  sheet().animate = ((frames: never, options: KeyframeAnimationOptions) => {
    if (options.pseudoElement === '::backdrop') {
      const fade = { frames, currentTime: 0, pause() {}, cancel() {} }
      fades.push(fade)
      return fade
    }
    const run: Run = { frames, cancelled: false, onfinish: null, cancel: () => (run.cancelled = true) }
    runs.push(run)
    return run
  }) as never
  await refit()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  closed.mockClear()
})

describe('where a sheet let go comes to rest', () => {
  const half = 450
  const at = (from: 'half' | 'whole', down: number, speed = 0) => placeAfter({ from, down, speed, half, height: WHOLE })

  it('takes the nearer place, and a flick its way', () => {
    expect([at('half', 230), at('half', 220), at('whole', 220), at('whole', 230)]).toEqual(['half', 'whole', 'whole', 'half'])
    expect(at('half', 400, -1)).toBe('whole')
    expect(at('half', 100, 1)).toBe('half')
    expect(at('whole', 300, -1)).toBe('whole')
  })

  it('closes from the whole place by a flick down or a pull far below the half-way one', () => {
    expect(at('whole', 60, 1)).toBe('out')
    expect(at('whole', 450 + 100)).toBe('half')
    expect(at('whole', 450 + 120)).toBe('out')
  })

  it('closes from the half-way place by a third of what shows, or a flick', () => {
    expect(at('half', 450 + 100)).toBe('half')
    expect(at('half', 450 + 120)).toBe('out')
    expect(at('half', 450 + 20, 1)).toBe('out')
  })

  it('stays whole when the finger already scrolls the list', () => {
    expect(at('half', 0, 1)).toBe('whole')
  })
})

it('opens half-way, cut to what the peek says', () => {
  expect(isHalf()).toBe(true)
})

it('has one place while the content is hardly taller than the peek, and two once it grows', async () => {
  await act(async () => root.render(null))
  content = 380
  await act(async () => root.render(createElement(BottomSheet, { title: 'Attach', onClose: closed, peek: () => peek, children: createElement('p', null, 'Rows') })))
  Object.defineProperty(sheet().firstElementChild, 'offsetHeight', { get: () => content })
  await refit()
  expect(isWhole()).toBe(true)
  content = WHOLE
  await refit()
  expect(isHalf()).toBe(true)
})

describe('a finger', () => {
  it('pulls it up along with itself, keeps the page as dim, and leaves it whole', async () => {
    await finger('touchstart', 500, 0)
    expect((await finger('touchmove', 480, 100)).defaultPrevented).toBe(true)
    expect(sheet().style.height).toBe('')
    expect(sheet().style.transform).toBe('translateY(438px)')
    await finger('touchmove', 192, 900)
    expect(sheet().style.transform).toBe('translateY(150px)')
    expect(fades).toHaveLength(0)
    await finger('touchend', 192, 1100)
    expect(runs[0]!.frames).toEqual([{ transform: 'translateY(150px)' }, { transform: 'none' }])
    await finish()
    expect(isWhole()).toBe(true)
  })

  it('goes on into the list once the sheet is whole, and back out of it', async () => {
    await finger('touchstart', 900, 0)
    await finger('touchmove', 900 - 8 - 450 - 60, 900)
    expect(sheet().style.transform).toBe('translateY(0px)')
    expect(sheet().scrollTop).toBe(60)
    await finger('touchmove', 900 - 8 - 440, 1000)
    expect(sheet().scrollTop).toBe(0)
    expect(sheet().style.transform).toBe('translateY(10px)')
  })

  it('puts it back half-way after a short pull up', async () => {
    await pull(-100)
    expect(runs[0]!.frames).toEqual([{ transform: 'translateY(350px)' }, { transform: HALF }])
    await finish()
    expect(isHalf()).toBe(true)
  })

  it('opens it whole with a flick up, and leaves the next one to the list', async () => {
    await flick(-60)
    await finish()
    expect(isWhole()).toBe(true)
    await finger('touchstart', 500, 100)
    expect((await finger('touchmove', 440, 150)).defaultPrevented).toBe(false)
  })

  it('takes it from whole to half-way, and from there out', async () => {
    await flick(-60)
    await finish()
    await pull(300)
    expect(runs.at(-1)!.frames.at(-1)!.transform).toBe(HALF)
    await finish()
    expect(isHalf()).toBe(true)
    expect(fades).toHaveLength(0)
    await pull(175)
    expect(fades[0]).toMatchObject({ currentTime: 500 })
    expect(sheet().dataset.leaving).toBe('')
    await finish()
    expect(closed).toHaveBeenCalledOnce()
  })

  it('gives the sheet back to the place it was pulled from when a second one touches', async () => {
    const second = [{ clientX: 200, clientY: 600 }]
    await finger('touchstart', 500, 0)
    await finger('touchmove', 142, 600)
    await finger('touchstart', 142, 700, second)
    expect(runs[0]!.frames.at(-1)!.transform).toBe(HALF)
    await finish()
    expect(isHalf()).toBe(true)
  })

  it('catches the sheet on its way and takes it from there', async () => {
    await flick(-60)
    const computed = vi.spyOn(window, 'getComputedStyle').mockReturnValue({ transform: 'matrix(1, 0, 0, 1, 0, 200)', maxHeight: '', getPropertyValue: () => '' } as never)
    await finger('touchstart', 500, 100)
    await finger('touchmove', 518, 200)
    computed.mockRestore()
    expect(runs[0]!.cancelled).toBe(true)
    expect(sheet().style.transform).toBe('translateY(210px)')
  })
})

it('changes places at once with reduced motion', async () => {
  still = true
  await flick(-60)
  expect(isWhole()).toBe(true)
  await pull(300)
  expect(isHalf()).toBe(true)
  expect(runs).toHaveLength(0)
})

describe('without a finger', () => {
  const scroll = (top: number) =>
    act(async () => {
      sheet().scrollTop = top
      sheet().dispatchEvent(new Event('scroll'))
    })

  it('opens whole when the browser scrolls to a focused row below the cut', async () => {
    await scroll(80)
    expect(isWhole()).toBe(true)
    expect(sheet().scrollTop).toBe(80)
  })

  it('grows by a line that came over the rows instead of opening whole', async () => {
    content += 36
    peek! += 36
    await scroll(36)
    expect(isHalf()).toBe(true)
    expect(sheet().scrollTop).toBe(0)
  })
})
