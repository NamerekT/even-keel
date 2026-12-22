// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import type { ChainBlock } from '../state.js'
import { useArrival, type Arrival } from './useArrival.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const NONE = { chain: { projects: {} }, tasks: [], trackers: [] } as unknown as EvenKeelState
const TASK = { id: 'ABC-1', open: true } as ChainBlock

let root: Root
let host: HTMLElement
let narrow: boolean
/** The arrival of every render since the task came into the chain. */
let seen: (Arrival | null)[]
let entry: ReturnType<typeof useArrival>

function Probe({ blocks }: { blocks: ChainBlock[] }) {
  entry = useArrival(NONE, 'p', blocks, () => {})
  if (blocks.length > 0) seen.push(entry.arrival)
  return null
}

beforeEach(() => {
  narrow = false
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

  it('has it landed at once on a narrow screen', async () => {
    narrow = true
    await show([])
    await act(async () => entry.move('ABC-1', 'Task'))
    await show([TASK])
    expect(seen.every((each) => each?.id === 'ABC-1' && !each.flying)).toBe(true)
  })
})
