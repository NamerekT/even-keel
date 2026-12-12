import { describe, expect, it } from 'vitest'
import { notice, textNotice } from '../../../src/notice/notice.js'
import { NO_PROFILE, type RunProfile } from '../../../src/sessions/profiles.js'
import { copyOf, draftOf, effortsFor, fieldOfNotice, fieldsOf, withAgent } from './profileDraft.js'

const deep: RunProfile = { id: 'deep', name: 'Deep', provider: 'claude', model: 'opus', effort: 'high', window: 300_000, prompt: 'Plan first.' }

describe('profileDraft', () => {
  it('gives back the fields it was made of', () => {
    const { id: _id, name: _name, ...fields } = deep
    expect(fieldsOf(draftOf(deep, 'Deep'))).toEqual(fields)
    expect(fieldsOf(draftOf(NO_PROFILE, ''))).toEqual(NO_PROFILE)
  })

  it('keeps no model without an agent and refuses a window that is not a count', () => {
    expect(fieldsOf({ ...draftOf(deep, ''), provider: '' })).toMatchObject({ provider: null, model: null })
    expect(fieldsOf({ ...draftOf(deep, ''), window: 'many' })).toBeUndefined()
  })

  it('drops the model with its agent, and the effort the new agent does not take', () => {
    const draft = draftOf(deep, 'Deep')
    expect(withAgent(draft, 'claude')).toBe(draft)
    expect(withAgent(draft, 'codex')).toMatchObject({ provider: 'codex', model: '', effort: 'high', window: '300000' })
    expect(effortsFor('codex')).not.toContain('no-such-level')
    expect(withAgent({ ...draft, effort: 'no-such-level' }, 'codex').effort).toBe('')
  })

  it('names the field a refusal is about', () => {
    expect(fieldOfNotice(notice('profile.nameTaken', { name: 'Deep' }))).toBe('name')
    expect(fieldOfNotice(notice('profile.windowOver', { window: 300_000, context: 200_000, model: 'haiku' }))).toBe('window')
    expect(fieldOfNotice(textNotice('anything else'))).toBeNull()
  })

  it('copies a profile under a free name', () => {
    const copy = copyOf(deep, [deep])
    expect(copy.name).not.toBe('Deep')
    expect(copy.fields).toMatchObject({ provider: 'claude', model: 'opus' })
    expect(copy.fields).not.toHaveProperty('id')
  })
})
