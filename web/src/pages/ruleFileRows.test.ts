import { describe, expect, it } from 'vitest'
import { baseOf, choiceOf, heldOf, heldValues, inherits, rulesOn, type RuleLevels } from './ruleFileRows.js'

const shared = { place: 'user', file: 'comments.md' } as const
const own = { place: 'project', file: 'api.md' } as const
const levels: RuleLevels = {
  shared: { 'user:comments.md': { strict: true, except: ['**/*.test.ts'] } },
  own: { 'user:comments.md': { on: false }, 'project:api.md': { shots: true } },
}
const general: RuleLevels = { ...levels, own: null }

describe('the rows of rules files on the settings (BTN-2184)', () => {
  it('starts a shared rule of a project from the general settings, any other from the defaults', () => {
    expect(baseOf(shared, levels)).toEqual({ on: true, strict: true, shots: false, except: ['**/*.test.ts'] })
    expect(baseOf(own, levels)).toEqual({ on: true, strict: false, shots: false, except: [] })
    expect(baseOf(shared, general)).toEqual({ on: true, strict: false, shots: false, except: [] })
    expect([inherits(shared, levels), inherits(own, levels), inherits(shared, general)]).toEqual([true, false, false])
  })

  it('holds what the project changes in a shared rule and null where it inherits', () => {
    expect(heldOf(shared, 'on', levels)).toBe(false)
    expect(heldOf(shared, 'strict', levels)).toBeNull()
  })

  it('holds the value in force of a rule with nothing above it', () => {
    expect(heldOf(shared, 'strict', general)).toBe(true)
    expect(heldOf(shared, 'on', general)).toBe(true)
    expect(heldOf(own, 'shots', levels)).toBe(true)
    expect(heldOf(own, 'except', levels)).toEqual([])
  })

  it('gives every field of every rule a key of its own', () => {
    const values = heldValues([shared, own], levels)
    expect(Object.keys(values)).toHaveLength(8)
    expect(values['user:comments.md|on']).toBe(false)
    expect(values['project:api.md|shots']).toBe(true)
  })

  it('inherits again when a project sets a shared rule to the general value', () => {
    expect(choiceOf(shared, 'strict', false, levels)).toBe(false)
    expect(choiceOf(shared, 'strict', true, levels)).toBeNull()
    expect(choiceOf(shared, 'except', ['**/*.test.ts'], levels)).toBeNull()
    expect(choiceOf(own, 'strict', false, levels)).toBe(false)
    expect(choiceOf(shared, 'strict', false, general)).toBe(false)
  })

  it('names the rules a session gets: all but those turned off', () => {
    const files = [{ file: 'comments.md', paths: [] }, { file: 'language.md', paths: [] }]
    expect(rulesOn('user', files, { 'user:comments.md': { on: false }, 'project:language.md': { on: false } })).toEqual(['language.md'])
    expect(rulesOn('project', files, undefined)).toEqual(['comments.md', 'language.md'])
  })
})
