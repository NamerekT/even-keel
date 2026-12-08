import { describe, expect, it } from 'vitest'
import { isCodeFile, parseExceptions, parseLineCounts, sectionsOf } from './files.js'

describe('isCodeFile', () => {
  it('takes source code and leaves texts, data, libraries, builds and minified files out', () => {
    expect(isCodeFile('src/chain/order.ts')).toBe(true)
    expect(isCodeFile('web/src/App.tsx')).toBe(true)
    expect(isCodeFile('Program.cs')).toBe(true)
    expect(isCodeFile('docs/guide.md')).toBe(false)
    expect(isCodeFile('package-lock.json')).toBe(false)
    expect(isCodeFile('vendor/lib/big.js')).toBe(false)
    expect(isCodeFile('web/dist/assets/index.js')).toBe(false)
    expect(isCodeFile('static/app.min.js')).toBe(false)
    expect(isCodeFile('types/api.d.ts')).toBe(false)
    expect(isCodeFile('Makefile')).toBe(false)
  })
})

describe('parseLineCounts', () => {
  it('keeps the code files over the norm, the longest first', () => {
    const out = ['dev:src/a.ts\u00001200', 'dev:src/b.ts\u0000500', 'dev:docs/c.md\u00005000', 'dev:src/odd:name.ts\u0000900', ''].join('\n')
    expect(parseLineCounts(out, 'dev', 800)).toEqual([
      { path: 'src/a.ts', lines: 1200 },
      { path: 'src/odd:name.ts', lines: 900 },
    ])
  })
})

describe('parseExceptions', () => {
  it('takes the paths a Linguist mark is set on', () => {
    const out = ['src/gen.ts', 'linguist-generated', 'true', 'src/gen.ts', 'linguist-vendored', 'unspecified', 'src/own.ts', 'linguist-generated', 'unspecified', 'lib/x.js', 'linguist-vendored', 'set', ''].join('\0')
    expect([...parseExceptions(out)]).toEqual(['src/gen.ts', 'lib/x.js'])
  })
})

describe('sectionsOf', () => {
  it('splits by # and ## headings, the biggest first, a # in a code block no heading', () => {
    const text = ['Intro', '# Title', 'short', '## Big', 'a'.repeat(50), '```', '# not a heading', '```', '### Small inside Big', 'b'].join('\n')
    const sections = sectionsOf(text, (each) => each.length)
    expect(sections.map((each) => each.title)).toEqual(['Big', 'Title', ''])
    expect(sections[0]!.bytes).toBeGreaterThan(50)
  })
})
