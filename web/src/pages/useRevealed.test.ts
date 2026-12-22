// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRevealed } from './useRevealed.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface Row {
  id: string
  milestone: string | null
  open: boolean
}

interface Shown {
  rows: Row[]
  ghost?: string
  arrival?: string
}

let root: Root
let host: HTMLElement
let got: ReturnType<typeof useRevealed<Row>>

function Probe({ rows, ghost, arrival }: Shown) {
  got = useRevealed({ blocks: rows, ghost: (row) => row.id === ghost, target: ghost ?? arrival ?? '', held: arrival ?? '', arriving: arrival !== undefined, empty: undefined })
  return null
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const show = (shown: Shown) => act(async () => root.render(createElement(Probe, shown)))
const open = () => got.view.sections.map((section) => section.milestone)
const row = (id: string, milestone: string | null): Row => ({ id, milestone, open: true })
const chain = [row('a', 'v1'), row('b', 'v2'), row('c', 'v3')]

describe('useRevealed', () => {
  it('opens a folded milestone for a ghost and folds it back when the ghost goes', async () => {
    await show({ rows: chain })
    const withGhost = [chain[0]!, { ...row('g', 'v2'), open: false }, ...chain.slice(1)]

    await show({ rows: withGhost, ghost: 'g' })
    expect([open(), got.settled]).toEqual([['v1', 'v2'], 1])

    await show({ rows: chain })
    expect(open()).toEqual(['v1'])
  })

  it('keeps the milestone of a task that landed open', async () => {
    const landed = [...chain.slice(0, 2), row('g', 'v2'), chain[2]!]
    await show({ rows: landed, arrival: 'g' })
    await show({ rows: landed })
    expect(open()).toEqual(['v1', 'v2'])
  })

  it('keeps the last open milestone when a run lands above it', async () => {
    await show({ rows: chain })
    await act(async () => got.reveal())
    await show({ rows: [chain[0]!, row('g', null), ...chain.slice(1)] })
    expect(open()).toEqual(['v1', null, 'v2'])
  })

  it('keeps the last open milestone over a ghost of such a run, and opens nothing more when the ghost goes', async () => {
    await show({ rows: chain })
    await act(async () => got.reveal())
    await show({ rows: [chain[0]!, { ...row('g', null), open: false }, ...chain.slice(1)], ghost: 'g' })
    expect([open(), got.settled]).toEqual([['v1', null, 'v2'], 3])

    await show({ rows: chain })
    expect(open()).toEqual(['v1', 'v2'])
  })

  it('folds to the milestones that are kept', async () => {
    await show({ rows: chain })
    await act(async () => got.reveal())
    await act(async () => got.reveal())
    await act(async () => got.fold(1))
    expect(open()).toEqual(['v1', 'v2'])
  })
})
