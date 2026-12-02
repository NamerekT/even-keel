import { describe, expect, it } from 'vitest'
import { labelWrapSpots, missingLabelBases, styleRules } from './labelWrapRules.js'

describe('styleRules', () => {
  it('reads rules inside @media and @supports with their lines, and skips the at-rules themselves', () => {
    const css = '.a { color: red; }\n@media (max-width: 760px) {\n  .b,\n  .c { min-width: 0 }\n}\n'
    expect(styleRules(css).map((rule) => [rule.selector, rule.line, [...rule.declarations]])).toEqual([
      ['.a', 1, [['color', 'red']]],
      ['.b, .c', 3, [['min-width', '0']]],
    ])
  })
  it('does not take a brace inside a string or a comment for a rule', () => {
    const css = "/* .x { } */\n.a[title='{'] { overflow-wrap: anywhere; }"
    expect(styleRules(css).map((rule) => rule.selector)).toEqual([".a[title='{']"])
  })
})

describe('labelWrapSpots', () => {
  it('refuses overflow-wrap: anywhere on a button, a plaque or a task key', () => {
    expect(labelWrapSpots('.foot .button { overflow-wrap: anywhere; }')).toEqual([{ line: 1, text: '.foot .button' }])
    expect(labelWrapSpots('.chip { word-break: break-all }')).toHaveLength(1)
    expect(labelWrapSpots('.row > .block__key { overflow-wrap: anywhere }')).toHaveLength(1)
  })
  it('refuses min-width: 0 on a button, which lets WebKit squeeze it under its label', () => {
    expect(labelWrapSpots('.button-with-tip > .button { flex: 1; min-width: 0; }')).toEqual([{ line: 1, text: '.button-with-tip > .button' }])
  })
  it('lets through a rule about something inside or around a label, and a class that only starts with the name', () => {
    expect(labelWrapSpots('.button .icon { min-width: 0 }')).toEqual([])
    expect(labelWrapSpots('.button-with-tip { min-width: 0; overflow-wrap: anywhere }')).toEqual([])
    expect(labelWrapSpots('.tagline { overflow-wrap: anywhere }')).toEqual([])
    expect(labelWrapSpots('.button { overflow-wrap: break-word; min-width: 4em }')).toEqual([])
  })
})

describe('missingLabelBases', () => {
  const sheets = {
    'styles/controls.css': '.button {\n  cursor: pointer;\n  overflow-wrap: break-word;\n}',
    'styles/chain.css': '.chip,\n.tag { white-space: nowrap; }\n.block__key { white-space: nowrap }\n.archived__key { white-space: nowrap }',
  }
  it('finds every base in place', () => {
    expect(missingLabelBases(sheets)).toEqual([])
  })
  it('names a base whose declaration is gone', () => {
    expect(missingLabelBases({ ...sheets, 'styles/controls.css': '.button { cursor: pointer }' })).toEqual(['styles/controls.css .button { overflow-wrap: break-word }'])
  })
})
