import { describe, expect, it } from 'vitest'
import { orderMoves, type RowBox } from './orderMoves.js'

describe('orderMoves', () => {
  const view = { top: 100, bottom: 500 }
  const list = { top: 100, bottom: 1000 }
  const box = (id: string, top: number, height = 60): RowBox => ({ id, top, height })
  const before = [box('A', 120), box('B', 180), box('C', 900)]
  const moved = (after: RowBox[], within = list) => orderMoves(before, after, within, view).map(({ id, from, fade }) => [id, from, fade])

  it('glides a row that was on screen and stays on it, and leaves alone one that did not move', () => {
    expect(moved([box('B', 120), box('A', 180), box('C', 900)])).toEqual([['B', 60, false], ['A', -60, false]])
  })

  it('fades in, a short way from its place, a row that comes from beyond the edge or was not drawn: the list is never empty', () => {
    expect(moved([box('C', 120), box('D', 180), box('A', 240)])).toEqual([['C', 16, true], ['D', 16, true], ['A', -120, false]])
  })

  it('moves nothing beyond the edge', () => {
    expect(moved([box('C', 120), box('B', 900), box('A', 960)])).toEqual([['C', 16, true]])
  })

  it('takes along a row that kept its rank and was pushed by one that came or went', () => {
    expect(moved([box('D', 120), box('A', 180), box('B', 240)])).toEqual([['D', 16, true], ['A', -60, false], ['B', -60, false]])
    expect(moved([box('B', 120)])).toEqual([['B', 60, false]])
  })

  it('counts a tall opened row as seen while any part of it is', () => {
    const tall = [box('A', -300, 500), box('B', 200)]
    const after = [box('B', 120), box('A', 180, 500)]
    const scrolled = { top: -300, bottom: 1000 }
    expect(orderMoves(tall, after, scrolled, view).map(({ id, from, fade }) => [id, from, fade])).toEqual([['B', 80, false], ['A', -480, false]])
  })

  it('starts no row beyond the ends of the list it lands in: a shorter list would get a scrollbar for the glide', () => {
    expect(moved([box('B', 120)], { top: 120, bottom: 200 })).toEqual([['B', 20, false]])
    expect(moved([box('D', 120), box('E', 180)], { top: 120, bottom: 240 })).toEqual([['D', 16, true], ['E', 0, true]])
  })

  it('lifts the row that changed its place over the rows it passes', () => {
    const after = [box('C', 120), box('A', 180), box('B', 240)]
    const near = [box('A', 120), box('B', 180), box('C', 240)]
    expect(orderMoves(near, after, list, view).map(({ id, lifted }) => [id, lifted])).toEqual([['C', true], ['A', false], ['B', false]])
  })
})
