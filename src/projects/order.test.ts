import { describe, expect, it } from 'vitest'
import { byProjectOrder, mergeOrder, orderProjects } from './order.js'

describe('orderProjects', () => {
  it('keeps the saved order, drops the projects gone and puts the new ones at the end', () => {
    expect(orderProjects(['C', 'GONE', 'A'], ['A', 'B', 'C', 'D'])).toEqual(['C', 'A', 'B', 'D'])
  })

  it('is the config’s order while nothing is saved', () => {
    expect(orderProjects([], ['A', 'B'])).toEqual(['A', 'B'])
  })
})

describe('mergeOrder', () => {
  it('puts the named projects, in their new order, into the places they held', () => {
    expect(mergeOrder(['A', 'X', 'B', 'Y', 'C'], ['C', 'A', 'B'])).toEqual(['C', 'X', 'A', 'Y', 'B'])
  })

  it('takes the whole list as it is', () => {
    expect(mergeOrder(['A', 'B'], ['B', 'A'])).toEqual(['B', 'A'])
  })
})

describe('byProjectOrder', () => {
  it('sorts the queue by the projects’ order, a project the order lacks last', () => {
    expect(byProjectOrder(['GONE', 'C', 'A'], ['A', 'B', 'C'])).toEqual(['A', 'C', 'GONE'])
  })
})
