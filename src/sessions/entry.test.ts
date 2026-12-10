import { describe, expect, it } from 'vitest'
import { hitsOf, placeOf } from './entry.js'

describe('placeOf', () => {
  it("gives a read's lines from its offset and limit, or Copilot's view range", () => {
    expect(placeOf('Read', { file_path: 'a.ts', offset: 530, limit: 17 })).toEqual({ range: { from: 530, to: 546 } })
    expect(placeOf('Read', { file_path: 'a.ts', offset: 40 })).toEqual({ range: { from: 40 } })
    expect(placeOf('Read', { file_path: 'a.ts', limit: 20 })).toEqual({ range: { from: 1, to: 20 } })
    expect(placeOf('Read', { file_path: 'a.ts' })).toEqual({})
    expect(placeOf('Read', { file_path: 'a.ts', view_range: [10, 20] })).toEqual({ range: { from: 10, to: 20 } })
    expect(placeOf('Read', { file_path: 'a.ts', view_range: [10, -1] })).toEqual({ range: { from: 10 } })
  })

  it("gives a search's folder", () => {
    expect(placeOf('Grep', { pattern: 'x', path: ' web/src ' })).toEqual({ scope: 'web/src' })
    expect(placeOf('Glob', { pattern: 'x' })).toEqual({})
    expect(placeOf('Bash', { command: 'ls', path: 'x' })).toEqual({})
  })
})

describe('hitsOf', () => {
  it("counts a search's files and matches as its output tells them", () => {
    expect(hitsOf('Found 3 files\na.ts\nb.ts\nc.ts')).toEqual({ files: 3 })
    expect(hitsOf('Found 1 file\na.ts')).toEqual({ files: 1 })
    expect(hitsOf('No matches found')).toEqual({ files: 0, matches: 0 })
    expect(hitsOf('a.ts:3:x\nC:\\b.ts:4:x\na.ts:8:x')).toEqual({ files: 2, matches: 3 })
    expect(hitsOf('a.ts:x')).toBeUndefined()
    expect(hitsOf('')).toBeUndefined()
  })
})
