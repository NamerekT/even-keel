import { describe, expect, it } from 'vitest'
import { alignCounts, alignSpots } from './alignRules.js'

const texts = (css: string) => alignSpots(css).map((spot) => spot.text)

describe('alignSpots', () => {
  it('counts the middle of the small letters and a shift in px or em', () => {
    expect(texts('.a { vertical-align: middle; }\n.b { vertical-align: -2px }\n.c { VERTICAL-ALIGN: 0.15em !important; }')).toEqual([
      'vertical-align: middle',
      'vertical-align: -2px',
      'vertical-align: 0.15em !important',
    ])
  })

  it('counts a shift in px or em inside calc() too', () => {
    expect(texts('.a { vertical-align: calc(1em - 2px); }')).toEqual(['vertical-align: calc(1em - 2px)'])
  })

  it('lets through a shift counted from the capitals and the other keywords', () => {
    expect(texts('.a { vertical-align: calc((1cap - 14px) / 2); }\n.b { vertical-align: top; }\n.c { vertical-align: baseline; }\n.d { vertical-align: 0; }')).toEqual([])
  })

  it('does not count align-items: baseline, a comment or a class of the same name', () => {
    expect(texts('.a { align-items: baseline; }\n/* vertical-align: middle; */\n.vertical-align { color: inherit; }')).toEqual([])
  })

  it('names the line, inside a media query as well', () => {
    expect(alignSpots('/* one\n two */\n@media (max-width: 760px) {\n  .a {\n    vertical-align: middle;\n  }\n}')).toEqual([{ line: 5, text: 'vertical-align: middle' }])
  })
})

describe('alignCounts', () => {
  it('counts per file, files without a spot left out, keys sorted', () => {
    expect(alignCounts({ 'b.css': '.a { vertical-align: middle; } .b { vertical-align: 1px; }', 'a.css': '.a { vertical-align: 1px; }', 'c.css': '.a { color: inherit; }' })).toEqual({
      'a.css': 1,
      'b.css': 2,
    })
  })
})
