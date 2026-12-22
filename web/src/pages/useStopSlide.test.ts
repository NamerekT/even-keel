// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStopSlide } from './useStopSlide.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const GAP = 8
const HEIGHTS: Record<string, number> = { task: 46, stop: 28, choice: 38, add: 34 }

let root: Root
let host: HTMLElement
let started: { node: string; from: string; name: string; cancelled: boolean }[]
let still: boolean
/** What a slide under way still holds back of a row's margin, by name. */
let held: Record<string, number>

const nameOf = (node: HTMLElement) => node.dataset.name ?? 'list'
const kindOf = (node: HTMLElement) => nameOf(node).split(':')[0]!

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  started = []
  still = false
  held = {}
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener: () => {}, removeEventListener: () => {} }))
  const top = (node: HTMLElement): number => {
    if (node.matches('ol')) return 0
    const above = node.previousElementSibling as HTMLElement | null
    const from = above === null ? 0 : top(above) + HEIGHTS[kindOf(above)]! + GAP
    return from + (held[nameOf(node)] ?? 0)
  }
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return top(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (!this.matches('ol')) return HEIGHTS[kindOf(this)]!
    const last = this.lastElementChild as HTMLElement
    return top(last) + HEIGHTS[kindOf(last)]!
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const name = frames[0]!.marginTop === undefined ? 'marginBottom' : 'marginTop'
    const entry = { node: nameOf(this), from: String(frames[0]![name]), name, cancelled: false }
    started.push(entry)
    const cancel = () => {
      entry.cancelled = true
      delete held[entry.node]
    }
    return { cancel, addEventListener: () => {} } as unknown as Animation
  } as unknown as HTMLElement['animate']
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

function Chain({ rows, view = 'p1' }: { rows: string[]; view?: string }) {
  const listRef = useRef<HTMLDivElement>(null)
  useStopSlide(listRef, view)
  return createElement(
    'div',
    { ref: listRef },
    createElement(
      'ol',
      { className: 'chain__blocks' },
      rows.map((name) => {
        const [kind, id] = name.split(':')
        // `choice:a` stands in the row of the stop `a`, whose time it edits.
        const block = kind === 'task' ? name : id
        return createElement('li', { key: name, 'data-name': name, className: kind === 'stop' || kind === 'choice' ? 'act' : kind, 'data-block': block })
      }),
    ),
  )
}
const show = (rows: string[], view?: string) => act(async () => root.render(createElement(Chain, { rows, view })))
const moves = () => started.map(({ node, name, from }) => `${node} ${name} ${from}`)

describe('useStopSlide', () => {
  it('uncovers the choice as the rows under it move down', async () => {
    await show(['task:1', 'task:2'])
    await show(['task:1', 'choice', 'task:2'])
    expect(moves()).toEqual(['choice marginBottom -46px'])
  })

  it('goes from the choice to the lower row of its stop', async () => {
    await show(['task:1', 'choice', 'task:2'])
    await show(['task:1', 'stop:a', 'task:2'])
    expect(moves()).toEqual(['stop:a marginBottom 10px'])
  })

  it('brings up what stood under a stop taken out', async () => {
    await show(['task:1', 'stop:a', 'task:2'])
    await show(['task:1', 'task:2'])
    expect(moves()).toEqual(['task:2 marginTop 36px'])
  })

  it('brings up the add row under a choice closed at the end', async () => {
    await show(['task:1', 'choice', 'add'])
    await show(['task:1', 'add'])
    expect(moves()).toEqual(['add marginTop 46px'])
  })

  it('takes the room of an add row that goes as its stop comes', async () => {
    await show(['task:1', 'choice', 'add'])
    await show(['task:1', 'stop:a'])
    expect(moves()).toEqual(['stop:a marginBottom 52px'])
  })

  it('goes on from where the rows are when a stop comes while they still close', async () => {
    await show(['task:1', 'choice', 'task:2'])
    await show(['task:1', 'task:2'])
    held = { 'task:2': 20 }
    await show(['task:1', 'choice', 'task:2'])
    expect(started[0]!.cancelled).toBe(true)
    expect(moves().at(-1)).toBe('choice marginBottom -26px')
  })

  it('leaves a moved stop to the drag, and a new time and a new view alone', async () => {
    await show(['task:1', 'stop:a', 'task:2', 'task:3'])
    await show(['task:1', 'task:2', 'stop:a', 'task:3'])
    await show(['task:1', 'task:2', 'choice:a', 'task:3'])
    await show(['task:1', 'task:2'], 'p2')
    expect(started).toEqual([])
  })

  it('stands still under reduced motion', async () => {
    still = true
    await show(['task:1', 'task:2'])
    await show(['task:1', 'choice', 'task:2'])
    expect(started).toEqual([])
  })
})
