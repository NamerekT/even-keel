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

/** A finger's event at a point; `at` — its time, ms. */
async function finger(type: string, x: number, y: number, at: number) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }]
  Object.defineProperties(event, { touches: { value: touches }, timeStamp: { value: at } })
  await act(async () => void sheet().querySelector('p')!.dispatchEvent(event))
  return event
}

beforeEach(async () => {
  still = false
  runs = []
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(createElement(Page)))
  Object.defineProperty(sheet(), 'offsetHeight', { value: 300 })
  sheet().animate = ((frames: { transform: string }[]) => {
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
