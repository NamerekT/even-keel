import { describe, expect, it } from 'vitest'
import { mergeRuleSwitches, ruleKey, ruleOfKey, rulePatched, ruleRows, ruleSwitchesOf } from './ruleFiles.js'

describe('ruleOfKey', () => {
  it('names the place and the path, and back', () => {
    expect(ruleOfKey('user:ts/style.md')).toEqual({ place: 'user', file: 'ts/style.md' })
    expect(ruleKey({ place: 'project', file: 'a.md' })).toBe('project:a.md')
  })

  it.each(['style.md', 'team:style.md', 'user:style.txt', 'user:../style.md', 'user:/style.md', 'user:a//b.md', 'user:a\\b.md', 'user:./b.md'])('refuses %s', (key) => {
    expect(ruleOfKey(key)).toBeUndefined()
  })
})

describe('ruleSwitchesOf', () => {
  it('keeps the fields named, the masks trimmed and each once', () => {
    expect(ruleSwitchesOf({ on: false, except: [' src\\a.ts ', 'src/a.ts', ''] })).toEqual({ on: false, except: ['src/a.ts'] })
    expect(ruleSwitchesOf({})).toBeUndefined()
  })

  it.each([null, [], 'on', { on: 'no' }, { except: 'a' }, { except: [1] }, { strictly: true }])('refuses %j', (value) => {
    expect(ruleSwitchesOf(value)).toBeNull()
  })
})

describe('mergeRuleSwitches', () => {
  it('lays a project over Even Keel field by field', () => {
    const wider = { 'user:a.md': { strict: true, except: ['x'] }, 'user:b.md': { on: false } }
    expect(mergeRuleSwitches(wider, { 'user:a.md': { except: [] }, 'project:c.md': { shots: true } })).toEqual({
      'user:a.md': { strict: true, except: [] },
      'user:b.md': { on: false },
      'project:c.md': { shots: true },
    })
  })
})

describe('rulePatched', () => {
  const user = { place: 'user', file: 'a.md' } as const

  it('drops a shared field that says the default', () => {
    expect(rulePatched({ strict: true, shots: true }, { strict: false }, user, null)).toEqual({ shots: true })
    expect(rulePatched({ strict: true }, { strict: false, except: [] }, user, null)).toBeUndefined()
  })

  it('keeps a project\'s own answer about a shared rule, null takes it back', () => {
    expect(rulePatched(undefined, { strict: false }, user, 'id-abc')).toEqual({ strict: false })
    expect(rulePatched({ strict: false, on: false }, { strict: null }, user, 'id-abc')).toEqual({ on: false })
  })

  it('drops the default of a project\'s own rule: it inherits nothing', () => {
    expect(rulePatched({ on: false }, { on: true }, { place: 'project', file: 'a.md' }, 'id-abc')).toBeUndefined()
  })
})

describe('ruleRows', () => {
  it('names every rule with a row, one turned off as off and held by nothing (BTN-2185)', () => {
    const switches = { 'user:a.md': { strict: true }, 'user:off.md': { on: false, strict: true, shots: true }, 'user:idle.md': { except: ['x'] }, 'wrong.md': { strict: true } }
    expect(ruleRows(switches)).toEqual([
      { place: 'user', file: 'a.md', strict: true, shots: false, except: [] },
      { place: 'user', file: 'off.md', on: false, strict: false, shots: false, except: [] },
      { place: 'user', file: 'idle.md', strict: false, shots: false, except: ['x'] },
    ])
  })
})
