import { describe, expect, it } from 'vitest'
import { changedLabels, meaningsOf, undescribed } from './labels.js'

describe('label descriptions (BTN-2279)', () => {
  it('reads those that say something', () => {
    expect(meaningsOf([{ name: 'bug', description: ' broken ' }, { name: 'ui', description: '' }, { name: 'old', description: null }, { name: 'bug', description: 'twice' }])).toEqual({ labelMeanings: { bug: 'broken' } })
    expect(meaningsOf([{ name: 'ui' }])).toEqual({})
  })

  it('gives a text only to a label without one, by its name in any case, cut to the limit', () => {
    const labels = [{ name: 'bug', description: '' }, { name: 'ui', description: 'its own' }, { name: 'old' }]
    expect(undescribed(labels, { BUG: 'something broken', UI: 'the page', new: 'x' }, 10)).toEqual([{ label: labels[0], description: 'something…' }])
  })
})

describe('label changes', () => {
  it('removes before adding, ignores case and blanks, and keeps the first spelling', () => {
    expect(changedLabels(['Bug', 'BUG', 'old'], { remove: [' OLD ', 'bug'], add: [' bug ', 'New', 'NEW', ''] })).toEqual(['bug', 'New'])
    expect(changedLabels(['Bug'], { remove: [], add: ['BUG'] })).toEqual(['Bug'])
  })
})
