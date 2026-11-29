import { describe, expect, it } from 'vitest'
import { importantFonts, touchFieldRuleOk } from './touchFieldRules.js'

const rule = (selector: string, declarations: string) => `body { font: var(--text-15)/1.5 var(--font); }
@media (pointer: coarse) {
  ${selector} {
    ${declarations}
  }
}
`
const fields = "input:not([type='checkbox'], [type='radio']),\n  textarea,\n  select,\n  [contenteditable]:not([contenteditable='false'])"

describe('touchFieldRuleOk', () => {
  it('takes a rule under pointer: coarse that gives every field 16 px with !important', () => {
    expect(touchFieldRuleOk(rule(fields, 'font-size: var(--text-16) !important;'))).toBe(true)
    expect(touchFieldRuleOk(rule(fields, 'font-size: 18px !important'))).toBe(true)
  })
  it('refuses a size under 16 px', () => {
    expect(touchFieldRuleOk(rule(fields, 'font-size: var(--text-15) !important;'))).toBe(false)
  })
  it('refuses a size without !important, which a field class would beat', () => {
    expect(touchFieldRuleOk(rule(fields, 'font-size: var(--text-16);'))).toBe(false)
  })
  it('refuses a rule that leaves out one of the fields', () => {
    expect(touchFieldRuleOk(rule("input:not([type='checkbox']), textarea, select", 'font-size: var(--text-16) !important;'))).toBe(false)
  })
  it('does not count a field named only inside :not()', () => {
    expect(touchFieldRuleOk(rule('input, select, [contenteditable], div:not(textarea)', 'font-size: var(--text-16) !important;'))).toBe(false)
  })
  it('refuses the rule outside pointer: coarse, where it would change the desktop', () => {
    expect(touchFieldRuleOk(`${fields} { font-size: var(--text-16) !important; }`)).toBe(false)
    expect(touchFieldRuleOk(`@media (hover: none) { ${fields} { font-size: var(--text-16) !important; } }`)).toBe(false)
  })
  it('does not take a rule that is commented out', () => {
    expect(touchFieldRuleOk(`/* ${rule(fields, 'font-size: var(--text-16) !important;')} */`)).toBe(false)
  })
})

describe('importantFonts', () => {
  it('finds a font or font-size set with !important, by line', () => {
    const css = '.a {\n  font-size: var(--text-12) !important;\n}\n.b { font: var(--text-13)/1.4 var(--mono) !important; }\n'
    expect(importantFonts(css)).toEqual([
      { line: 2, text: 'font-size: var(--text-12) !important;' },
      { line: 4, text: '.b { font: var(--text-13)/1.4 var(--mono) !important; }' },
    ])
  })
  it('passes other !important declarations, font-weight and comments', () => {
    expect(importantFonts('.a { text-align: right !important; font-weight: 600 !important; }\n/* font-size: 1px !important */')).toEqual([])
  })
})
