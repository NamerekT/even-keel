import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { setLanguage } from '../i18n/index.js'
import { isSlow, runningCommand, usualText, withTook } from './usualTimes.js'

setLanguage('ru')

const call = (tool: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: '2026-11-18T10:00:00.000Z', kind: 'tool', text: `Bash ${tool}`, tool, detail: `run ${tool}`, ...extra })

describe('withTook (BTN-1303)', () => {
  it('puts a later read\'s times on the calls it names and keeps the rest as they are', () => {
    const lines = [call('a'), call('b', { took: 5_000 }), { at: '', kind: 'text', text: 'x' } as FeedLine]
    const next = withTook(lines, { a: 95_000, b: 5_000 })
    expect(next.map((line) => line.took)).toEqual([95_000, 5_000, undefined])
    expect(next[1]).toBe(lines[1])
    expect(withTook(lines, { b: 5_000 })).toBe(lines)
    expect(withTook(lines, undefined)).toBe(lines)
  })
})

describe('runningCommand (BTN-1303)', () => {
  it("gives the turn's running command its start and usual time", () => {
    const lines = [call('a', { took: 1_000 }), call('b')]
    expect(runningCommand(lines, 'Bash b', { 'run b': 40 })).toEqual({ since: '2026-11-18T10:00:00.000Z', usual: 40 })
  })

  it('gives none for an ended call, another tool, or a command without a usual time', () => {
    expect(runningCommand([call('b', { took: 1_000 })], 'Bash b', { 'run b': 40 })).toBeNull()
    expect(runningCommand([call('b')], 'Read x', { 'run b': 40 })).toBeNull()
    expect(runningCommand([call('b')], 'Bash b', {})).toBeNull()
    expect(runningCommand([call('b')], null, { 'run b': 40 })).toBeNull()
  })
})

describe('the usual time beside a call', () => {
  it('is slow over twice the usual time only', () => {
    expect(isSlow(80_001, 40)).toBe(true)
    expect(isSlow(80_000, 40)).toBe(false)
    expect(isSlow(80_001, undefined)).toBe(false)
  })

  it('is written as the time beside it', () => {
    expect(usualText(40, 95_000)).toBe('0:40')
    expect(usualText(3, 9_000)).toBe('3 с')
    expect(usualText(0.4, 9_000)).toBe('0 с')
  })
})
