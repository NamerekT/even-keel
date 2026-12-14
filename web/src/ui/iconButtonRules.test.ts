import { describe, expect, it } from 'vitest'
import { listedExceptions } from './iconButtonRules.js'

const DOC = [
  '## Icon button',
  '',
  '### Icon button exceptions',
  '',
  '| Selector | Why |',
  '| --- | --- |',
  '| `.b-close` | smaller |',
  '| `.a-remove` | red |',
  '',
  '### Next section',
  '',
  '| `.not-listed` | x |',
  '',
].join('\n')

describe('listedExceptions', () => {
  it('reads the first backticked cell of each row of the section, sorted', () => {
    expect(listedExceptions(DOC)).toEqual(['.a-remove', '.b-close'])
  })
  it('reads the same list from a document with CRLF line ends, as git writes it on Windows', () => {
    expect(listedExceptions(DOC.replace(/\n/g, '\r\n'))).toEqual(['.a-remove', '.b-close'])
  })
  it('gives nothing when the section is missing', () => {
    expect(listedExceptions('## Icon button\n')).toEqual([])
  })
})
