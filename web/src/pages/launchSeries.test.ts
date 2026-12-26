import { describe, expect, it } from 'vitest'
import type { LaunchDay } from '../../../src/chain/launches.js'
import { launchSeries } from './launchSeries.js'

const day = (counts: Record<string, number>): LaunchDay => ({ day: '2026-12-01', counts })
const many = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`P${index}`, index]))
const slotsOf = (counts: Record<string, number>) => Object.fromEntries(Object.keys(counts).map((id, index) => [id, index]))

describe('launchSeries', () => {
  it('puts the busiest project first and leaves out one with no launches', () => {
    const { top, rest } = launchSeries([day({ A: 1, B: 4 }), day({ A: 2 })], { A: 1, B: 2, C: 3 })
    expect(top).toEqual([
      { project: 'B', slot: 2, total: 4, counts: [4, 0] },
      { project: 'A', slot: 1, total: 3, counts: [1, 2] },
    ])
    expect(rest).toBeNull()
  })

  it('keeps eight projects and sums the others into one', () => {
    const { top, rest } = launchSeries([day(many), day({ P1: 1 })], slotsOf(many))
    expect(top.map((each) => each.project)).toEqual(['P10', 'P9', 'P8', 'P7', 'P6', 'P5', 'P4', 'P3'])
    // P0 never ran, so it is not among the others either.
    expect(rest).toEqual({ projects: ['P1', 'P2'], total: 4, counts: [3, 1] })
  })

  it('puts a removed project among the others, however busy it was', () => {
    const { top, rest } = launchSeries([day({ A: 1, gone: 9 })], { A: 1 })
    expect(top.map((each) => each.project)).toEqual(['A'])
    expect(rest).toEqual({ projects: ['gone'], total: 9, counts: [9] })
  })

  it('keeps the order of the projects between equals', () => {
    expect(launchSeries([day({ B: 2, A: 2 })], { A: 1, B: 2 }).top.map((each) => each.project)).toEqual(['A', 'B'])
  })
})
