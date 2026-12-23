// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sameData, still } from './still.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

interface RowProps {
  block: { id: string; title: string; sessions: { at: string }[]; live?: boolean }
  onPick?: ((id: string) => void) | null
}

const drawn = vi.fn()
const Row = still(
  function Row({ block, onPick }: RowProps) {
    drawn(block.title)
    return createElement('button', { disabled: onPick == null, onClick: () => onPick?.(block.id) }, block.title)
  },
  ({ block }) => block.live === true,
)

const host = document.createElement('div')
let root: Root
const show = (props: RowProps) => act(async () => root.render(createElement(Row, props)))
const block = (title = 'Task', live?: boolean): RowProps['block'] => ({ id: 'ABC-1', title, sessions: [{ at: '2026-01-01' }], ...(live && { live }) })

beforeEach(() => {
  drawn.mockClear()
  root = createRoot(host)
})
afterEach(() => act(async () => root.unmount()))

it('does not draw again for equal data in new objects and new handlers', async () => {
  await show({ block: block(), onPick: () => {} })
  const first = drawn.mock.calls.length
  await show({ block: block(), onPick: () => {} })
  expect(drawn.mock.calls.length).toBe(first)
})

it('draws changed data, and data of a row that shows the time every time', async () => {
  await show({ block: block() })
  await show({ block: block('Renamed') })
  expect(host.textContent).toBe('Renamed')
  await show({ block: block('Renamed', true) })
  const live = drawn.mock.calls.length
  await show({ block: block('Renamed', true) })
  expect(drawn.mock.calls.length).toBeGreaterThan(live)
})

it('calls the latest handler though it was not drawn again', async () => {
  const old = vi.fn()
  const latest = vi.fn()
  await show({ block: block(), onPick: old })
  await show({ block: block(), onPick: latest })
  host.querySelector('button')!.click()
  expect(old).not.toHaveBeenCalled()
  expect(latest).toHaveBeenCalledWith('ABC-1')
})

it('draws again when a handler goes or comes: a button without one is off', async () => {
  await show({ block: block(), onPick: () => {} })
  expect(host.querySelector('button')!.disabled).toBe(false)
  await show({ block: block(), onPick: null })
  expect(host.querySelector('button')!.disabled).toBe(true)
})

it('compares plain data by value and everything else by identity', () => {
  expect(sameData({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true)
  expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false)
  expect(sameData([1, 2], [1])).toBe(false)
  expect(sameData([], {})).toBe(false)
  expect(sameData(null, {})).toBe(false)
  expect(sameData(new Map([['a', 1]]), new Map([['a', 1]]))).toBe(false)
  expect(sameData(createElement('i'), createElement('i'))).toBe(false)
})
