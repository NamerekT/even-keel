// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FoldBody, FoldList, FoldPresence } from './Fold.js'
import { foldTime } from './foldTime.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement
/** How tall the content of a fold is, by the fold's class; a shut one takes no room itself. */
let heights: Record<string, number>

beforeEach(() => {
  heights = {}
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  if (!('getAnimations' in HTMLElement.prototype)) Object.assign(HTMLElement.prototype, { getAnimations: () => [] })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return Object.entries(heights).find(([name]) => this.parentElement?.classList.contains(name))?.[1] ?? 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

const timeOf = (selector: string) => host.querySelector<HTMLElement>(selector)!.style.getPropertyValue('--fold-time')

describe('the time a notice folds in (BTN-2359)', () => {
  it('stays the shared one for a line, grows with the height and stops at the longest', () => {
    expect(foldTime(0, 120, 300)).toBe(120)
    expect(foldTime(52, 120, 300)).toBe(120)
    expect(foldTime(80, 120, 300)).toBeGreaterThan(120)
    expect(foldTime(80, 120, 300)).toBeLessThan(foldTime(110, 120, 300))
    expect(foldTime(900, 120, 300)).toBe(300)
  })

  it('is set as a notice comes and again as it goes', async () => {
    heights.band = 900
    await act(async () => root.render(createElement(FoldPresence, { className: 'band', children: 'an error' })))
    expect(timeOf('.band')).toBe('300ms')
    heights.band = 40
    await act(async () => root.render(createElement(FoldPresence, { className: 'band', children: null })))
    expect(timeOf('.band')).toBe('120ms')
  })

  it('counts the notices that grow from nothing inside the notice, not the shut ones', async () => {
    heights = { outer: 40, inner: 40, shut: 900 }
    const inside = (first: string) => [
      createElement(FoldPresence, { key: 'a', className: 'inner', children: first }),
      createElement(FoldPresence, { key: 'b', className: 'shut', children: null }),
    ]
    await act(async () => root.render(createElement(FoldPresence, { className: 'outer', children: inside('an error') })))
    expect(timeOf('.outer')).toBe(`${foldTime(80, 120, 300)}ms`)
  })

  it('is given to the neighbours in a list: the line between them goes with the notice', async () => {
    heights.item = 900
    const list = (...keys: string[]) => act(async () => root.render(createElement(FoldList, { items: keys.map((key) => ({ key, children: key })), itemClassName: 'item' })))
    await list('a', 'b')
    heights.item = 40
    await list('b')
    expect(host.querySelector<HTMLElement>('.ui-fold-list')!.style.getPropertyValue('--fold-time-beside')).toBe('120ms')
  })

  it('leaves what a press opens at the shared one', async () => {
    heights.pressed = 900
    await act(async () => root.render(createElement(FoldBody, { open: true, className: 'pressed', children: 'details' })))
    expect(timeOf('.pressed')).toBe('')
  })
})
