// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFieldGlide } from './useFieldGlide.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
/** The row's own height with no glide, and what a running glide shows instead. */
let natural = 34
let shown: number | null = null
let still = false
let runs: { frames: Keyframe[]; cancel: () => void; onfinish: (() => void) | null }[] = []

function Row({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useFieldGlide(ref, text)
  return createElement('div', { ref, className: 'row' }, createElement('textarea'))
}

const type = (text: string) => act(async () => root.render(createElement(Row, { text })))
const row = () => host.querySelector<HTMLElement>('.row')!
const finish = (index: number) => {
  runs[index]!.cancel()
  runs[index]!.onfinish!()
}

beforeEach(async () => {
  natural = 34
  shown = null
  still = false
  runs = []
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: still }) as MediaQueryList)
  Object.defineProperty(HTMLDivElement.prototype, 'offsetHeight', { get: () => shown ?? natural, configurable: true })
  HTMLDivElement.prototype.animate = function (frames: Keyframe[]) {
    const run = { frames, cancel: () => { shown = null }, onfinish: null }
    shown = parseFloat(String(frames[0]!.height))
    runs.push(run)
    return run
  } as never
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await type('')
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('useFieldGlide', () => {
  it('glides from the old height to the new one when the text takes one more line', async () => {
    natural = 56
    await type('two lines')
    expect(runs.map((run) => run.frames)).toEqual([[{ height: '34px' }, { height: '56px' }]])
    expect(row().dataset.gliding).toBe('')
    finish(0)
    expect(row().dataset.gliding).toBeUndefined()
  })

  it('does nothing while the height stays', async () => {
    await type('one')
    expect(runs).toHaveLength(0)
  })

  it('turns to the new height from where a running glide got to', async () => {
    natural = 56
    await type('two lines')
    shown = 45
    natural = 78
    await type('three lines')
    expect(runs[1]!.frames).toEqual([{ height: '45px' }, { height: '78px' }])
  })

  it('glides back when the field loses the focus and folds to one line', async () => {
    natural = 79
    await type('text')
    finish(0)
    natural = 44
    await act(async () => host.querySelector('textarea')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(runs[1]!.frames).toEqual([{ height: '79px' }, { height: '44px' }])
  })

  it('jumps with reduced motion', async () => {
    still = true
    natural = 56
    await type('two lines')
    expect(runs).toHaveLength(0)
  })
})
