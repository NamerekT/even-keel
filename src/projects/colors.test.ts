import { describe, expect, it } from 'vitest'
import { colorsOf, paletteSlot, projectColorOf } from './colors.js'

describe('projectColorOf', () => {
  it('takes a slot of the palette or an own colour, the latter in lower case', () => {
    expect([1, 8, '#1a2b3c', '#A0B1C2'].map(projectColorOf)).toEqual([1, 8, '#1a2b3c', '#a0b1c2'])
  })

  it('refuses anything else', () => {
    for (const value of [0, 9, 1.5, '3', '#abc', '#1a2b3c4d', 'red', '', null, undefined]) expect(projectColorOf(value)).toBeUndefined()
  })
})

describe('colorsOf', () => {
  it('keeps an own colour, which takes no slot of the palette', () => {
    expect(colorsOf(['a', 'b', 'c'], { b: '#1a2b3c' })).toEqual({ a: 1, b: '#1a2b3c', c: 2 })
  })
})

describe('paletteSlot', () => {
  it('goes back to the slot the project had', () => {
    expect(paletteSlot(5, [1, 2])).toBe(5)
  })

  it('takes the first slot no other project has where there was none', () => {
    expect(paletteSlot('#1a2b3c', [1, '#000000', 2, null])).toBe(3)
    expect(paletteSlot(null, [])).toBe(1)
  })

  it('takes the first slot once all are taken', () => {
    expect(paletteSlot(null, [1, 2, 3, 4, 5, 6, 7, 8])).toBe(1)
  })
})
