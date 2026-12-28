import { describe, expect, it } from 'vitest'
import { seriesStyle } from './series.js'

describe('seriesStyle', () => {
  it('takes a slot of the palette, an own colour as it is, or the grey of none', () => {
    expect([3, '#1a2b3c', null].map((color) => seriesStyle(color))).toEqual([{ '--series': 'var(--series-3)' }, { '--series': '#1a2b3c' }, { '--series': 'var(--series-other)' }])
  })
})
