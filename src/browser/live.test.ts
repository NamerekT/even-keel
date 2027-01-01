import { describe, expect, it } from 'vitest'
import { dropAtOf, encodeRecord, Held, inputsOf, letsGo, pagePoint, queueInput, recordReader, takesOver, type RecordHead, type TabInput } from './live.js'
import type { PlaceAnchor } from './place.js'

const INFO = { width: 1280, height: 800, scale: 1 }

describe('the records', () => {
  it('come out whole from any pieces', () => {
    const jpeg = Uint8Array.from({ length: 300 }, (_, index) => index % 256)
    const bytes = [encodeRecord({ watch: 'w1' }), encodeRecord({ n: 1, info: INFO }, jpeg), encodeRecord({}), encodeRecord({ n: 2, info: INFO }, jpeg.subarray(5))]
    const stream = Buffer.concat(bytes)
    for (const step of [1, 7, 100, stream.length]) {
      const got: [RecordHead, number[]][] = []
      const read = recordReader((head, picture) => got.push([head, [...picture]]))
      for (let at = 0; at < stream.length; at += step) read(stream.subarray(at, at + step))
      expect(got).toEqual([[{ watch: 'w1' }, []], [{ n: 1, info: INFO }, [...jpeg]], [{}, []], [{ n: 2, info: INFO }, [...jpeg.subarray(5)]]])
    }
  })

  it('refuse a stream that is not one of ours', () => {
    expect(() => recordReader(() => {})(new TextEncoder().encode('<!doctype html>'))).toThrow(/not a frame/)
  })
})

describe('queueInput', () => {
  const queued = (...inputs: TabInput[]) => {
    const queue: TabInput[] = []
    for (const input of inputs) queueInput(queue, input)
    return queue
  }
  const move = (x: number): TabInput => ({ kind: 'mouse', type: 'move', x, y: 0 })
  const down: TabInput = { kind: 'mouse', type: 'down', x: 2, y: 0 }

  it('keeps only the last of the moves in a row, and the order around them', () => {
    expect(queued(move(1), move(2), down, move(3), move(4))).toEqual([move(2), down, move(4)])
  })

  it('adds up the wheel at one place', () => {
    const wheel = (x: number, dy: number): TabInput => ({ kind: 'wheel', x, y: 0, dx: 1, dy })
    expect(queued(wheel(5, 10), wheel(5, 20), wheel(6, 5))).toEqual([{ kind: 'wheel', x: 5, y: 0, dx: 2, dy: 30 }, wheel(6, 5)])
  })

  it('keeps only where an element of the mirror is scrolled to now', () => {
    const scroll = (id: number, y: number): TabInput => ({ kind: 'scroll', id, x: 0, y })
    expect(queued(scroll(1, 10), scroll(1, 20), scroll(2, 5), scroll(1, 30))).toEqual([scroll(1, 20), scroll(2, 5), scroll(1, 30)])
  })
})

describe('Held', () => {
  it('lets go of the keys, the buttons and the fingers still down', () => {
    const held = new Held()
    const key = { kind: 'key', key: 'a', code: 'KeyA', keyCode: 65 } as const
    held.note({ ...key, type: 'down', text: 'a' })
    held.note({ kind: 'key', type: 'down', key: 'b', code: 'KeyB', keyCode: 66, text: 'b' })
    held.note({ kind: 'key', type: 'up', key: 'b', code: 'KeyB', keyCode: 66 })
    held.note({ kind: 'mouse', type: 'down', x: 1, y: 2 })
    held.note({ kind: 'mouse', type: 'move', x: 30, y: 40 })
    held.note({ kind: 'touch', type: 'start', points: [{ id: 1, x: 1, y: 1 }] })
    expect(held.release()).toEqual([{ ...key, type: 'up' }, { kind: 'mouse', type: 'up', x: 30, y: 40, button: 'left', clicks: 1 }, { kind: 'touch', type: 'cancel', points: [] }])
    expect(held.release()).toEqual([])
  })

  it('takes a file held over the page away again, and does not count it as held down', () => {
    const held = new Held()
    held.note({ kind: 'drag', type: 'over', x: 1, y: 2, types: ['image/png'] })
    expect(held.any).toBe(false)
    expect(held.release()).toEqual([{ kind: 'drag', type: 'leave' }])
    held.note({ kind: 'drag', type: 'over', x: 1, y: 2, types: [] })
    held.note({ kind: 'drag', type: 'leave' })
    expect(held.release()).toEqual([])
  })
})

describe('a file held over the page', () => {
  const over = (x: number): TabInput => ({ kind: 'drag', type: 'over', x, y: 2, types: ['image/png'], on: { id: 7, fx: 0, fy: 1 } })

  it('is taken as input, and the place it is dropped at too', () => {
    const batch: TabInput[] = [over(1), { kind: 'drag', type: 'leave' }]
    expect(inputsOf(batch)).toEqual(batch)
    expect(dropAtOf({ x: 1, y: 2, mods: 8, on: { id: 7, fx: 0, fy: 1 }, other: 1 })).toEqual({ x: 1, y: 2, mods: 8, on: { id: 7, fx: 0, fy: 1 } })
    for (const wrong of [{ ...over(1), x: 'a' }, { ...over(1), types: 'image/png' }, { ...over(1), types: Array(21).fill('a') }, { ...over(1), type: 'drop' }]) expect(inputsOf([wrong])).toBeUndefined()
    for (const wrong of [null, { x: 1 }, { x: 1, y: 2, on: { id: 0, fx: 0, fy: 0 } }, { x: 1, y: 2, mods: 'a' }]) expect(dropAtOf(wrong)).toBeUndefined()
  })

  it('keeps only its latest place in the queue, and takes the tab while it is over the page', () => {
    const queue: TabInput[] = []
    for (const input of [over(1), over(2), { kind: 'drag', type: 'leave' } as const, over(3)]) queueInput(queue, input)
    expect(queue).toEqual([over(2), { kind: 'drag', type: 'leave' }, over(3)])
    expect([takesOver(over(1)), letsGo({ kind: 'drag', type: 'leave' }), letsGo(over(1))]).toEqual([true, true, false])
  })
})

describe('pagePoint', () => {
  it('gives the page its own pixels at any size of the picture', () => {
    expect(pagePoint(INFO, { left: 100, top: 50, width: 640, height: 400 }, 420, 250)).toEqual({ x: 640, y: 400 })
    expect(pagePoint(INFO, { left: 0, top: 0, width: 1920, height: 1200 }, 960, 300)).toEqual({ x: 640, y: 200 })
  })

  it('stays inside the page', () => {
    expect(pagePoint(INFO, { left: 10, top: 10, width: 640, height: 400 }, 0, 9_000)).toEqual({ x: 0, y: 799 })
  })
})

const ANCHOR: PlaceAnchor = { url: 'https://example.com/', tight: true, nodes: [{ path: ['x-card', 'p'], tag: 'p', name: '1a' }], left: [0, -4], top: [0, 0], right: [0, 4.5], bottom: [0, 0] }

it('does not take the tab from the agent to point at a place, but does to go to it', () => {
  const quiet: TabInput[] = [{ kind: 'look', at: null }, { kind: 'point', id: 'a', x: 1, y: 2 }, { kind: 'marks', marks: [] }]
  expect(quiet.map(takesOver)).toEqual([false, false, false])
  expect(takesOver({ kind: 'show', id: 'a' })).toBe(true)
})

describe('inputsOf', () => {
  it('takes what the page sends and nothing else', () => {
    const batch: TabInput[] = [
      { kind: 'mouse', type: 'down', x: 1, y: 2, button: 'right', clicks: 1, mods: 8 },
      { kind: 'wheel', x: 1, y: 2, dx: 0, dy: 100 },
      { kind: 'key', type: 'down', key: 'я', code: 'KeyZ', keyCode: 90, text: 'я', repeat: true },
      { kind: 'text', text: 'pasted' },
      { kind: 'touch', type: 'start', points: [{ id: 0, x: 1, y: 2 }] },
      { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true },
      { kind: 'go', to: 'reload' },
      { kind: 'url', url: 'localhost:4761/cart' },
      { kind: 'name', name: 'Stand' },
      { kind: 'pick', id: 'a', value: 'a'.repeat(1_000) },
      { kind: 'pick', id: 'a', value: null },
      { kind: 'look', at: { x: 1, y: 2 } },
      { kind: 'look', at: null },
      { kind: 'point', id: 'a', x: 1, y: 2 },
      { kind: 'point', id: 'b', x: 1, y: 2, area: { width: 30, height: 40 } },
      { kind: 'marks', marks: [{ id: 'a', anchor: ANCHOR }] },
      { kind: 'show', id: 'a' },
      { kind: 'mouse', type: 'down', x: 1, y: 2, button: 'left', on: { id: 7, fx: 0, fy: 1 } },
      { kind: 'touch', type: 'start', points: [{ id: 0, x: 1, y: 2 }], on: { id: 7, fx: 0.5, fy: 0.5 } },
      { kind: 'scroll', id: 7, x: 0, y: 700.5 },
      { kind: 'caret', id: 7, start: 0, end: 3 },
    ]
    expect(inputsOf(batch)).toEqual(batch)
    // With the block that stands for redrawn nodes (BTN-2611) it arrives whole; the batch above has an anchor of before it.
    const held = [{ kind: 'marks', marks: [{ id: 'a', anchor: { ...ANCHOR, nodes: [{ ...ANCHOR.nodes[0]!, weak: true }], around: { path: ['pre'], tag: 'pre', box: [60, 0, 200, 60.5] } } }] }]
    expect(inputsOf(held)).toEqual(held)
    for (const anchor of [null, { ...ANCHOR, nodes: [] }, { ...ANCHOR, left: [1, 0] }, { ...ANCHOR, nodes: [{ path: [1], tag: 'p', name: '' }] }, { ...ANCHOR, around: { path: ['pre'], tag: 'pre', box: [0, 0, 1] } }]) {
      expect(inputsOf([{ kind: 'marks', marks: [{ id: 'a', anchor }] }])).toBeUndefined()
    }
    for (const wrong of [{ kind: 'look' }, { kind: 'point', id: '', x: 1, y: 1 }, { kind: 'point', id: 'a', x: 1, y: 1, area: { width: 0, height: 5 } }, { kind: 'marks', marks: Array(51).fill({ id: 'a', anchor: ANCHOR }) }]) {
      expect(inputsOf([wrong])).toBeUndefined()
    }
    const down = { kind: 'mouse', type: 'down', x: 1, y: 2 }
    for (const wrong of [
      ...[null, { id: 0, fx: 0, fy: 0 }, { id: 7, fx: 1.1, fy: 0 }, { id: 7, fx: 0 }].map((on) => ({ ...down, on })),
      { kind: 'scroll', id: -1, x: 0, y: 0 },
      { kind: 'scroll', id: 7, x: 0 },
      { kind: 'caret', id: 7, start: -1, end: 0 },
      { kind: 'caret', id: 7, start: 0.5, end: 1 },
    ]) expect(inputsOf([wrong])).toBeUndefined()
    expect(inputsOf([{ kind: 'name', name: ' two\n lines ' }])).toEqual([{ kind: 'name', name: 'two lines' }])
    for (const wrong of [{ kind: 'go', to: 'away' }, { kind: 'url' }, { kind: 'url', url: 'a'.repeat(5_000) }, { kind: 'name', name: 'a'.repeat(61) }, { kind: 'pick', id: 'a' }, { kind: 'pick', value: 'a' }, { kind: 'pick', id: 'a', value: 'a'.repeat(1_001) }]) expect(inputsOf([wrong])).toBeUndefined()
    expect(inputsOf([{ kind: 'size', width: 10, height: 99_999.4 }])).toEqual([{ kind: 'size', width: 200, height: 4_096 }])
    for (const wrong of [{}, 'x', [null], [{ kind: 'mouse', type: 'press', x: 1, y: 1 }], [{ kind: 'mouse', type: 'down', x: '1', y: 1 }], [{ kind: 'close' }], [batch[0], { kind: 'text' }]]) {
      expect(inputsOf(wrong)).toBeUndefined()
    }
  })
})
