// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toast, ToastPresence } from './Toast.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Run {
  frames: { transform: string; opacity: number }[]
  progress: number
  cancelled: boolean
  onfinish: (() => void) | null
}

const WIDTH = 360
let root: Root
let host: HTMLElement
let still = false
let runs: Run[] = []
let show: (shown: boolean) => void
const closed = vi.fn()
const muted = vi.fn()

function Page({ closable }: { closable: boolean }) {
  const [shown, setShown] = useState(true)
  show = setShown
  const close = () => {
    closed()
    setShown(false)
  }
  const toast = createElement(Toast, {
    source: 'Even Keel',
    title: 'Version 0.2.0 is available',
    actions: [{ label: 'Mute', onClick: muted }],
    ...(closable ? { close: { label: 'Close', onClick: close } } : {}),
  })
  return createElement(ToastPresence, null, shown && toast)
}

const toast = () => host.querySelector<HTMLElement>('.toast')!
const finish = () => act(async () => runs.at(-1)!.onfinish?.())

async function render(closable = true) {
  await act(async () => root.render(createElement(Page, { closable })))
  Object.defineProperty(toast(), 'offsetWidth', { value: WIDTH })
  toast().animate = ((frames: Run['frames']) => {
    const run = {
      frames,
      progress: 0,
      cancelled: false,
      onfinish: null,
      cancel: () => (run.cancelled = true),
      effect: { getComputedTiming: () => ({ progress: run.progress }) },
    } as Run & { cancel: () => void }
    runs.push(run)
    return run
  }) as never
}

/** A finger's event on the toast's title; `at` is its time, ms, `fingers` how many are on the screen. */
async function finger(type: string, x: number, y: number, at: number, fingers = type === 'touchend' ? 0 : 1) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touches = Array.from({ length: fingers }, () => ({ clientX: x, clientY: y }))
  Object.defineProperties(event, { touches: { value: touches }, timeStamp: { value: at } })
  await act(async () => void toast().querySelector('.toast__title')!.dispatchEvent(event))
  return event
}

beforeEach(() => {
  still = false
  runs = []
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  closed.mockClear()
  muted.mockClear()
})

describe('a toast swiped with a finger', () => {
  it('has its close button last, and that still closes it', async () => {
    await render()
    const buttons = [...toast().querySelectorAll('button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['Mute', 'Close'])
    await act(async () => buttons.at(-1)!.click())
    expect(closed).toHaveBeenCalledOnce()
  })

  it.each([
    ['right', 1],
    ['left', -1],
  ])('goes with the finger to the %s and fades, and let go far is closed, not muted', async (_side, way) => {
    await render()
    await finger('touchstart', 195, 700, 0)
    expect((await finger('touchmove', 195 + way * 4, 700, 16)).defaultPrevented).toBe(false)
    expect((await finger('touchmove', 195 + way * 98, 702, 600)).defaultPrevented).toBe(true)
    expect(toast().style.transform).toBe(`translateX(${way * 90}px)`)
    expect(Number(toast().style.opacity)).toBeCloseTo(0.75)
    await finger('touchmove', 195 + way * 152, 702, 900)
    await finger('touchend', 195 + way * 152, 702, 1200)
    expect(runs[0]!.frames).toEqual([
      { transform: `translateX(${way * 144}px)`, opacity: 0.6 },
      { transform: `translateX(${way * 100}%)`, opacity: 0 },
    ])
    expect(closed).not.toHaveBeenCalled()
    await finish()
    expect(closed).toHaveBeenCalledOnce()
    expect(muted).not.toHaveBeenCalled()
  })

  it('is closed by a short flick, also one whose first move is already long and a little slanted', async () => {
    await render()
    await finger('touchstart', 195, 700, 0)
    await finger('touchmove', 225, 710, 16)
    await finger('touchmove', 250, 716, 32)
    await finger('touchend', 250, 716, 40)
    await finish()
    expect(closed).toHaveBeenCalledOnce()
  })

  it.each([
    ['a short slow swipe', 235, 900],
    ['a flick back the way it came', 215, 460],
  ])('comes back after %s', async (_name, x, at) => {
    await render()
    await finger('touchstart', 195, 700, 0)
    await finger('touchmove', 255, 700, 400)
    await finger('touchmove', x, 700, at)
    await finger('touchend', x, 700, at + 5)
    expect(runs[0]!.frames.at(-1)).toEqual({ transform: 'none', opacity: 1 })
    expect(toast().style.transform).toBe('')
    expect(toast().style.opacity).toBe('')
    expect(closed).not.toHaveBeenCalled()
  })

  it('comes back when the browser takes the touch or a second finger lands', async () => {
    await render()
    for (const [type, fingers] of [['touchcancel', 0], ['touchstart', 2]] as const) {
      await finger('touchstart', 195, 700, 0)
      await finger('touchmove', 385, 700, 400)
      await finger(type, 385, 700, 410, fingers)
      expect(toast().style.transform).toBe('')
      await finger('touchend', 385, 700, 420)
    }
    expect(closed).not.toHaveBeenCalled()
  })

  it('goes on from where it stands when caught on the way back', async () => {
    await render()
    await finger('touchstart', 195, 700, 0)
    await finger('touchmove', 303, 700, 400)
    await finger('touchend', 303, 700, 900)
    runs[0]!.progress = 0.4
    await finger('touchstart', 195, 700, 950)
    await finger('touchmove', 213, 700, 970)
    expect(runs[0]!.cancelled).toBe(true)
    expect(toast().style.transform).toBe('translateX(70px)')
  })

  it('leaves a tap, a scroll of the page and a swipe from the edge of the screen to the browser', async () => {
    await render()
    const paths: [number, number, number][] = [
      [195, 199, 703],
      [195, 199, 640],
      [195, 215, 660],
      [14, 120, 700],
      [380, 200, 700],
    ]
    for (const [from, to, y] of paths) {
      await finger('touchstart', from, 700, 0)
      expect((await finger('touchmove', to, y, 16)).defaultPrevented).toBe(false)
      await finger('touchend', to, y, 32)
    }
    expect(toast().style.transform).toBe('')
    expect(runs).toHaveLength(0)
  })

  it('is closed at once with reduced motion', async () => {
    still = true
    await render()
    await finger('touchstart', 195, 700, 0)
    await finger('touchmove', 385, 700, 400)
    await finger('touchend', 385, 700, 900)
    expect(runs).toHaveLength(0)
    expect(closed).toHaveBeenCalledOnce()
  })

  it('stands in its place again when it is shown anew before its slot is gone', async () => {
    await render()
    const held = toast()
    // The slot's exit runs until its transitions end.
    held.closest<HTMLElement>('.ui-fold__body')!.getAnimations = () => [{ finished: new Promise(() => {}) }] as never
    await finger('touchstart', 195, 700, 0)
    await finger('touchmove', 385, 700, 400)
    await finger('touchend', 385, 700, 900)
    await finish()
    expect(runs[0]!.cancelled).toBe(false)
    await act(async () => show(true))
    expect(toast()).toBe(held)
    expect(runs[0]!.cancelled).toBe(true)
    expect(held.style.transform).toBe('')
    expect(held.style.opacity).toBe('')
  })

  it('without a close button stays put', async () => {
    await render(false)
    await finger('touchstart', 195, 700, 0)
    expect((await finger('touchmove', 385, 700, 16)).defaultPrevented).toBe(false)
    await finger('touchend', 385, 700, 32)
    expect(runs).toHaveLength(0)
  })
})
