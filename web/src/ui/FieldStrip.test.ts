import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FieldStrip } from './FieldStrip.js'
import type { StripLine } from './fieldStripFit.js'

const classOf = (line: StripLine | null) =>
  /class="([^"]*)"/.exec(renderToStaticMarkup(createElement(FieldStrip, { line, children: createElement('input') })))![1]!.split(' ')

describe('FieldStrip', () => {
  it('names an error on the strip itself, for the red border of its field', () => {
    expect(classOf({ tone: 'error', text: 'Not found' })).toContain('field-strip--error')
  })
  it('names no error without one', () => {
    expect(classOf(null)).not.toContain('field-strip--error')
    expect(classOf({ tone: 'warn', text: 'Old' })).not.toContain('field-strip--error')
  })
})
