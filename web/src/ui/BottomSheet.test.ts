// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BottomSheet } from './BottomSheet.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Run {
  frames: { transform: string }[]
  onfinish: (() => void) | null
}

/** An animation of the dimmed page behind the sheet. */
interface Fade {
  frames: { opacity: number }[]
  currentTime: number
  paused: boolean
  gone: boolean
  pause: () => void
  cancel: () => void
}

let fades: Fade[] = []
let root: Root
let host: HTMLElement
let still = false
let runs: Run[] = []
const closed = vi.fn()

function Page() {
  const [open, setOpen] = useState(true)
  const onClose = () => {
    closed()
    setOpen(false)
  }
  return open ? createElement(BottomSheet, { title: 'Usage', onClose, children: createElement('p', null, 'Context') }) : null
}

const sheet = () => host.querySelector<HTMLDialogElement>('dialog')!
const finish = () => act(async () => runs.at(-1)!.onfinish?.())

/** A finger's event at a point; `at` — its time, ms; `others` — the fingers on the sheet besides it. */
async function finger(type: string, x: number, y: number, at: number, others: { clientX: number; clientY: number }[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touches = type === 'touchend' ? others : [{ clientX: x, clientY: y }, ...others]
  Object.defineProperties(event, { touches: { value: touches }, timeStamp: { value: at } })
  await act(async () => void sheet().querySelector('p')!.dispatchEvent(event))
  return event
}

beforeEach(async () => {
  still = false
  runs = []
  fades = []
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(Page)))
  Object.defineProperty(sheet(), 'offsetHeight', { value: 300 })
  sheet().animate = ((frames: { transform: string }[] & { opacity: number }[], options: KeyframeAnimationOptions) => {
    if (options.pseudoElement === '::backdrop') {
      const fade: Fade = { frames, currentTime: 0, paused: false, gone: false, pause: () => (fade.paused = true), cancel: () => (fade.gone = true) }
      fades.push(fade)
      return fade
    }
    const run: Run = { frames, onfinish: null }
    runs.push(run)
    return run
  }) as never
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  closed.mockClear()
})

describe('closing', () => {
  it('slides out below the edge first, and only then is gone', async () => {
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    expect(closed).not.toHaveBeenCalled()
    expect(sheet().dataset.leaving).toBe('')
    expect(runs[0]!.frames.at(-1)!.transform).toBe('translateY(100%)')
    await finish()
    expect(closed).toHaveBeenCalledOnce()
    expect(host.querySelector('dialog')).toBeNull()
  })

  it('takes a second press on the way out for nothing', async () => {
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    expect(runs).toHaveLength(1)
  })

  it('goes back down from where it stands when closed while still rising', async () => {
    const risen = 'matrix(1, 0, 0, 1, 0, 140)'
    const computed = vi.spyOn(window, 'getComputedStyle').mockReturnValue({ transform: risen, opacity: '0.4', getPropertyValue: () => '' } as never)
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    computed.mockRestore()
    expect(runs[0]!.frames[0]!.transform).toBe(risen)
    expect(fades.map(({ frames }) => frames)).toEqual([[{ opacity: 0.4 }, { opacity: 0 }]])
  })

  it('closes at once with reduced motion', async () => {
    still = true
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    expect(runs).toHaveLength(0)
    expect(closed).toHaveBeenCalledOnce()
  })
})

describe('a finger pulling it down', () => {
  it('moves the sheet with the finger and lets it out past a third of its height', async () => {
    await finger('touchstart', 100, 500, 0)
    expect((await finger('touchmove', 100, 504, 16)).defaultPrevented).toBe(false)
    expect((await finger('touchmove', 100, 520, 100)).defaultPrevented).toBe(true)
    await finger('touchmove', 101, 620, 900)
    const { transform } = sheet().style
    expect(transform).toBe('translateY(112px)')
    await finger('touchend', 101, 620, 1100)
    expect(runs[0]!.frames).toEqual([{ transform }, { transform: 'translateY(100%)' }])
    await finish()
    expect(closed).toHaveBeenCalledOnce()
  })

  it('lets it out on a short flick', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 520, 16)
    await finger('touchmove', 100, 550, 32)
    await finger('touchend', 100, 550, 40)
    expect(sheet().dataset.leaving).toBe('')
  })

  it('takes a flick for one though the finger slows down as it lifts', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 520, 16)
    await finger('touchmove', 100, 550, 32)
    await finger('touchmove', 100, 551, 48)
    await finger('touchend', 100, 551, 50)
    expect(sheet().dataset.leaving).toBe('')
  })

  it('puts it back when the pull was short and slow', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 520, 100)
    await finger('touchmove', 100, 550, 600)
    await finger('touchend', 100, 550, 900)
    expect(sheet().dataset.leaving).toBeUndefined()
    expect(sheet().style.transform).toBe('')
    expect(runs[0]!.frames.at(-1)!.transform).toBe('none')
    expect(closed).not.toHaveBeenCalled()
  })

  it('lightens the page behind as far as the sheet is down, and darkens it on the way back up', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 520, 100)
    expect(fades).toHaveLength(1)
    expect(fades[0]).toMatchObject({ frames: [{ opacity: 1 }, { opacity: 0 }], paused: true })
    const seen: number[] = []
    for (const y of [583, 538, 480, 900]) {
      await finger('touchmove', 100, y, 400)
      seen.push(fades[0]!.currentTime)
    }
    expect(seen).toEqual([250, 100, 0, 1000])
    expect(fades).toHaveLength(1)
  })

  it('darkens the page again from where the finger let go', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 583, 600)
    await finger('touchend', 100, 583, 900)
    expect(fades[0]!.gone).toBe(true)
    expect(fades[1]!.frames).toEqual([{ opacity: 0.75 }, { opacity: 1 }])
  })

  it('takes the rest of the dimming away as the sheet goes out', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 658, 900)
    await finger('touchend', 100, 658, 1100)
    expect(sheet().dataset.leaving).toBe('')
    expect(fades[0]!.gone).toBe(true)
    expect(fades[1]!.frames).toEqual([{ opacity: 0.5 }, { opacity: 0 }])
  })

  it('puts it back with its dimming when a second finger touches it mid-pull', async () => {
    const second = { clientX: 200, clientY: 600 }
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 583, 600)
    await finger('touchstart', 100, 583, 700, [second])
    expect(sheet().style.transform).toBe('')
    expect(runs.map(({ frames }) => frames)).toEqual([[{ transform: 'translateY(75px)' }, { transform: 'none' }]])
    expect(fades[0]!.gone).toBe(true)
    expect(fades[1]!.frames).toEqual([{ opacity: 0.75 }, { opacity: 1 }])

    await finger('touchmove', 100, 640, 800, [second])
    await finger('touchend', 100, 640, 900, [second])
    await finger('touchend', 200, 600, 950)
    expect(sheet().style.transform).toBe('')
    expect(runs).toHaveLength(1)
    expect(closed).not.toHaveBeenCalled()
  })

  it('leaves the finger behind when the sheet is closed mid-pull', async () => {
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 583, 600)
    await act(async () => sheet().querySelector<HTMLButtonElement>('.panel__close')!.click())
    await finger('touchmove', 100, 508, 700)
    await finger('touchend', 100, 508, 800)
    expect(fades.map(({ frames }) => frames.at(-1)!.opacity)).toEqual([0, 0])
    expect(runs).toHaveLength(1)
  })

  it('still follows the finger with reduced motion, and is whole at once when let go', async () => {
    still = true
    await finger('touchstart', 100, 500, 0)
    await finger('touchmove', 100, 583, 600)
    expect(fades[0]!.currentTime).toBe(250)
    await finger('touchend', 100, 583, 900)
    expect(fades).toHaveLength(1)
    expect(fades[0]!.gone).toBe(true)
  })

  // The stack of toasts stands inside the window on top (`ToastStack`), and a toast is swiped by its own rules.
  it('leaves a finger on a toast to the toast', async () => {
    sheet().querySelector('p')!.className = 'toasts'
    await finger('touchstart', 100, 500, 0)
    expect((await finger('touchmove', 100, 583, 400)).defaultPrevented).toBe(false)
    expect(sheet().style.transform).toBe('')
  })

  it('leaves a tap, a pull up, a sideways swipe and a scrolled sheet to the browser', async () => {
    const paths: [number, number][] = [
      [101, 503],
      [100, 440],
      [160, 520],
    ]
    for (const [x, y] of paths) {
      await finger('touchstart', 100, 500, 0)
      expect((await finger('touchmove', x, y, 16)).defaultPrevented).toBe(false)
      await finger('touchend', x, y, 32)
    }
    sheet().scrollTop = 40
    await finger('touchstart', 100, 500, 0)
    expect((await finger('touchmove', 100, 560, 16)).defaultPrevented).toBe(false)
    expect(runs).toHaveLength(0)
  })
})

describe('a list inside it', () => {
  it('is scrolled back up by the finger before the sheet is pulled', async () => {
    const text = sheet().querySelector('p')!
    text.scrollTop = 40
    await finger('touchstart', 100, 500, 0)
    expect((await finger('touchmove', 100, 560, 50)).defaultPrevented).toBe(false)
    await finger('touchend', 100, 560, 60)
    text.scrollTop = 0
    await finger('touchstart', 100, 500, 100)
    expect((await finger('touchmove', 100, 560, 150)).defaultPrevented).toBe(true)
  })
})
