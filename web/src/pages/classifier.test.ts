import { describe, expect, it } from 'vitest'
import type { SecretView } from '../../../src/state.js'
import { classifierChanges, classifierDraft } from './classifier.js'

const SECRETS = ['TALLY_LLM_KEY', 'EVEN_KEEL_DICTATION_KEY']

const variable = (name: string, value: string | null, extra: Partial<SecretView> = {}): SecretView => ({
  name,
  secret: SECRETS.includes(name),
  places: ['env'],
  readers: { tally: true, page: false },
  set: value !== null,
  value: SECRETS.includes(name) ? null : value,
  outer: false,
  sessions: null,
  required: false,
  ...extra,
})

const saved = [
  variable('TALLY_LLM_URL', 'https://llm.example.com'),
  variable('TALLY_LLM_KEY', 'key'),
  variable('TALLY_LLM_MODEL', null),
  variable('TALLY_LLM_DICTATION_MODEL', 'listener'),
  variable('EVEN_KEEL_DICTATION_KEY', 'google-key'),
]

describe('classifierDraft', () => {
  it('starts from the saved address and models, the keys blank', () => {
    expect(classifierDraft(saved)).toEqual({ url: 'https://llm.example.com', key: '', model: '', dictation: 'listener', google: '' })
  })
})

describe('classifierChanges', () => {
  it('is empty while nothing changed, blank keys keeping the saved one', () => {
    expect(classifierChanges(saved, { url: ' https://llm.example.com ', key: '', model: '', dictation: 'listener', google: ' ' })).toEqual({})
  })

  it('sends a changed field, a new key, and null for a cleared one that was set', () => {
    expect(classifierChanges(saved, { url: '', key: 'new-key', model: 'small', dictation: '', google: 'new-google-key' })).toEqual({
      TALLY_LLM_URL: null,
      TALLY_LLM_KEY: 'new-key',
      TALLY_LLM_MODEL: 'small',
      TALLY_LLM_DICTATION_MODEL: null,
      EVEN_KEEL_DICTATION_KEY: 'new-google-key',
    })
  })

  it('leaves out a variable from the service environment', () => {
    const outer = [variable('TALLY_LLM_URL', 'https://llm.example.com', { outer: true }), ...saved.slice(1)]
    expect(classifierChanges(outer, { url: 'https://other.example.com', key: '', model: 'small', dictation: 'listener', google: '' })).toEqual({ TALLY_LLM_MODEL: 'small' })
  })
})
