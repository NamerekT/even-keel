import { describe, expect, it } from 'vitest'
import { endlessSpots } from './endlessRules.js'

describe('endlessSpots', () => {
  it('takes an endless animation that stands under a modal window', () => {
    expect(endlessSpots('.lamp { animation: blink var(--motion-blink) ease-in-out infinite var(--endless); }')).toEqual([])
  })
  it('finds one that would run on under the window', () => {
    expect(endlessSpots('.a {\n  animation: spin 1s linear infinite;\n}')).toEqual([{ line: 2, text: 'animation: spin 1s linear infinite' }])
    expect(endlessSpots('.a { animation-iteration-count: infinite; }')).toHaveLength(1)
  })
  it('looks at each animation of a list, commas inside functions aside', () => {
    expect(endlessSpots('.a { animation: in 1s ease-out forwards, spin 1s linear infinite var(--endless); }')).toEqual([])
    expect(endlessSpots('.a { animation: pulse 1s calc(var(--i, 0) * 90ms) infinite var(--endless); }')).toEqual([])
    expect(endlessSpots('.a { animation: in 1s var(--endless), spin 1s infinite; }')).toHaveLength(1)
  })
  it('leaves alone a finite animation and a comment', () => {
    expect(endlessSpots('/* infinite */ .a { animation: in 1s ease-out; }')).toEqual([])
  })
})
