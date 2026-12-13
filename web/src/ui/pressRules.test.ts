import { describe, expect, it } from 'vitest'
import { stretchedPressSpots } from './pressRules.js'

const lines = (css: string) => stretchedPressSpots(css).map((spot) => spot.line)

describe('stretchedPressSpots', () => {
  it('finds a pseudo-element stretched over its block, inside a media query too', () => {
    const css = [
      ".a__key::after { content: ''; position: absolute; inset: 0; }",
      '@media (max-width: 700px) {',
      ".b__key:after { content: ''; position: absolute; top: 0; right: 0; bottom: 0; left: 0; }",
      '}',
      ".c__key::before { content: ''; position: absolute; inset: 0px 0; }",
    ].join('\n')
    expect(lines(css)).toEqual([1, 3, 5])
  })
  it('leaves alone an element, a layer that takes no press, a small button\'s larger touch area, a mark of its own size and a comment', () => {
    const css = [
      ".f::after { content: ''; position: absolute; inset: -4px; }",
      '.a { position: absolute; inset: 0; }',
      ".b::after { content: ''; position: absolute; inset: 0; pointer-events: none; }",
      ".c::before { content: ''; position: absolute; left: 0; top: 4px; width: 6px; }",
      "/* .d::after { content: ''; position: absolute; inset: 0; } */",
      '.e::after { border-radius: 8px; }',
      ".g::before { content: ''; position: absolute; inset: 0; width: 12px; margin: auto; }",
    ].join('\n')
    expect(lines(css)).toEqual([])
  })
})
