// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import type { ChainBlock } from '../state.js'
import { useArrival, type Arrival } from './useArrival.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const NONE = { chain: { projects: {} }, tasks: [], trackers: [] } as unknown as EvenKeelState
/** The tracker's answer: where ABC-1 would stand in the chain. */
const AIMED = { ...NONE, tasks: [{ id: 'ABC-1', project: 'p', title: 'Task', status: { name: 'Backlog', category: 'Backlog' }, priority: 'medium', milestone: null, parent: null, labels: [], blockedBy: [] }], chain: { projects: { p: { order: [], landing: { 'ABC-1': null } } } } } as unknown as EvenKeelState
const TASK = { id: 'ABC-1', open: true } as ChainBlock

let root: Root
let host: HTMLElement
let state: EvenKeelState
let narrow: boolean
/** The arrival of every render since the task came into the chain. */
let seen: (Arrival | null)[]
let entry: ReturnType<typeof useArrival>
const onCovered = vi.fn()

function Probe({ blocks }: { blocks: ChainBlock[] }) {
  entry = useArrival(state, 'p', blocks, onCovered)
  if (blocks.length > 0) seen.push(entry.arrival)
  return null
}

beforeEach(() => {
  narrow = false
  state = NONE
  onCovered.mockClear()
  seen = []
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') && narrow }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const show = (blocks: ChainBlock[]) => act(async () => root.render(createElement(Probe, { blocks })))

describe('useArrival', () => {
  it('has the arrival from the first render with the task in the chain', async () => {
    await show([])
    await act(async () => entry.move('ABC-1', 'Task'))
    await show([TASK])
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.every((each) => each?.id === 'ABC-1' && each.flying)).toBe(true)
  })

  it('shows the ghost of a pressed task while the chain is in sight, none under the panel of a narrow screen', async () => {
    state = AIMED
    await show([])
    await act(async () => entry.move('ABC-1', 'Task'))
    expect(entry.ghost?.id).toBe('ABC-1')
    narrow = true
    await show([])
    expect(entry.ghost).toBeNull()
  })

  it('on a narrow screen only tells of the task that came, each one once, and marks nothing under the panel', async () => {
    narrow = true
    await show([])
    await act(async () => entry.move('ABC-1', 'Task'))
    expect(onCovered).not.toHaveBeenCalled()
    await show([TASK])
    await act(async () => entry.settle('ABC-1'))
    await act(async () => entry.move('ABC-2', 'Second'))
    await show([TASK, { id: 'ABC-2', open: true } as ChainBlock])
    expect(onCovered.mock.calls).toEqual([['ABC-1'], ['ABC-2']])
    expect(seen.every((each) => each === null)).toBe(true)
    expect(entry.leaving).toBeNull()
  })

  it('marks the task once it is asked to be shown', async () => {
    narrow = true
    await show([TASK])
    await act(async () => entry.show('ABC-1'))
    expect(entry.arrival).toEqual({ id: 'ABC-1', flying: false, asked: true })
  })

  it('lands a locked blocker of the chain at once on a narrow screen: its own row was pressed', async () => {
    narrow = true
    await show([])
    await act(async () => entry.move('ABC-1', 'Task', true))
    await show([TASK])
    expect(seen.every((each) => each?.id === 'ABC-1' && !each.flying)).toBe(true)
    expect(onCovered).not.toHaveBeenCalled()
  })
})
