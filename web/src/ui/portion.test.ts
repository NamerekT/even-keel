import { describe, expect, it } from 'vitest'
import { portionOf, stepsShowing } from './portion.js'

describe('portionOf', () => {
  it('leaves a list of one portion whole, with nothing to press', () => {
    expect(portionOf(16, 0, 16)).toEqual({ shown: 16, next: 0, collapsible: false })
    expect(portionOf(0, 0, 16)).toEqual({ shown: 0, next: 0, collapsible: false })
  })

  it('opens one portion and adds one a press, to the end', () => {
    expect(portionOf(40, 0, 16)).toEqual({ shown: 16, next: 16, collapsible: false })
    expect(portionOf(40, 1, 16)).toEqual({ shown: 32, next: 8, collapsible: true })
    expect(portionOf(40, 2, 16)).toEqual({ shown: 40, next: 0, collapsible: true })
    // Presses past the end change nothing.
    expect(portionOf(40, 9, 16)).toEqual({ shown: 40, next: 0, collapsible: true })
  })

  it('keeps a short digest as the first view and adds whole portions over it', () => {
    expect(portionOf(5, 0, 16, 5)).toEqual({ shown: 5, next: 0, collapsible: false })
    expect(portionOf(30, 0, 16, 5)).toEqual({ shown: 5, next: 16, collapsible: false })
    expect(portionOf(30, 1, 16, 5)).toEqual({ shown: 21, next: 9, collapsible: true })
  })
})

describe('stepsShowing', () => {
  it('says how many presses bring the row at a place into view', () => {
    expect([0, 15, 16, 31, 32].map((at) => stepsShowing(at, 16))).toEqual([0, 0, 1, 1, 2])
    expect(stepsShowing(-1, 16)).toBe(0)
    expect([4, 5, 20, 21].map((at) => stepsShowing(at, 16, 5))).toEqual([0, 1, 1, 2])
  })
})
