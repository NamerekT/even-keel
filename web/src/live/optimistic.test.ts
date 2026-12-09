import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OptimisticValues } from './optimistic.js'

const LIMIT = 1000

interface Call {
  key: string
  value: boolean
  answer: (ok: boolean) => Promise<void>
}

let calls: Call[]
let values: OptimisticValues<boolean>
let changes: number

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  changes = 0
  values = new OptimisticValues<boolean>({
    send: (key, value) =>
      new Promise((resolve) => {
        calls.push({ key, value, answer: async (ok) => { resolve(ok); await Promise.resolve(); await Promise.resolve() } })
      }),
    same: Object.is,
    limitMs: LIMIT,
    changed: () => changes++,
  })
})

afterEach(() => vi.useRealTimers())

describe('OptimisticValues', () => {
  it('shows the new value at once, before the command answers', () => {
    values.seen('a', false)
    values.set('a', true)
    expect(values.shown('a', false)).toBe(true)
    expect(values.busy('a')).toBe(true)
    expect(calls).toMatchObject([{ key: 'a', value: true }])
    expect(changes).toBeGreaterThan(0)
  })

  it('keeps the value through the answer until the state brings it', async () => {
    values.seen('a', false)
    values.set('a', true)
    await calls[0]!.answer(true)
    expect(values.shown('a', false)).toBe(true)
    values.seen('a', true)
    expect(values.busy('a')).toBe(false)
    expect(values.shown('a', true)).toBe(true)
  })

  it('lets go when the state brought the value before the answer', async () => {
    values.seen('a', false)
    values.set('a', true)
    values.seen('a', true)
    expect(values.busy('a')).toBe(true)
    await calls[0]!.answer(true)
    expect(values.busy('a')).toBe(false)
  })

  it('a refused command puts the state value back', async () => {
    values.seen('a', false)
    values.set('a', true)
    await calls[0]!.answer(false)
    expect(values.busy('a')).toBe(false)
    expect(values.shown('a', false)).toBe(false)
  })

  it('folds quick changes into one more command with the last value', async () => {
    values.seen('a', false)
    values.set('a', true)
    values.set('a', false)
    values.set('a', true)
    expect(calls).toHaveLength(1)
    expect(values.shown('a', false)).toBe(true)
    await calls[0]!.answer(true)
    expect(calls).toHaveLength(1)
    values.set('a', false)
    expect(calls).toHaveLength(2)
    await calls[1]!.answer(true)
    values.seen('a', true)
    expect(values.shown('a', true)).toBe(false)
    values.seen('a', false)
    expect(values.busy('a')).toBe(false)
  })

  it('sends the latest value once the one in flight answers', async () => {
    values.seen('a', false)
    values.set('a', true)
    values.set('a', false)
    await calls[0]!.answer(true)
    expect(calls.map((call) => call.value)).toEqual([true, false])
    expect(values.shown('a', true)).toBe(false)
  })

  it('a state equal to the old value does not end the hold of a change back to it', async () => {
    values.seen('a', false)
    values.set('a', true)
    values.set('a', false)
    await calls[0]!.answer(true)
    await calls[1]!.answer(true)
    values.seen('a', false)
    expect(values.busy('a')).toBe(true)
    values.seen('a', true)
    expect(values.shown('a', true)).toBe(false)
    values.seen('a', false)
    expect(values.busy('a')).toBe(false)
  })

  it('past the limit after the answer the state value shows again', async () => {
    values.seen('a', false)
    values.set('a', true)
    await calls[0]!.answer(true)
    vi.advanceTimersByTime(LIMIT - 1)
    expect(values.shown('a', false)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(values.busy('a')).toBe(false)
    expect(values.shown('a', false)).toBe(false)
  })

  it('keeps each key apart', async () => {
    values.seen('a', false)
    values.seen('b', false)
    values.set('a', true)
    values.set('b', true)
    expect(calls.map((call) => call.key)).toEqual(['a', 'b'])
    await calls[1]!.answer(false)
    expect(values.shown('a', false)).toBe(true)
    expect(values.shown('b', false)).toBe(false)
  })
})
