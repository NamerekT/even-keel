import { describe, expect, it } from 'vitest'
import { DICTATION, DICTATION_KEY, isSecret, secretCatalog } from '../../../src/secrets/catalog.js'
import type { SecretView } from '../../../src/state.js'
import { afterSave, browserOnly, cleanOf, draftOf, formOf, incomplete, keptKey, keyState, modelsRequest, pickMode, roleOf, savedOf, troubleAt, type Saved } from './dictationForm.js'

const variables = (values: Record<string, string>): SecretView[] =>
  secretCatalog().map((spec) => ({ ...spec, set: spec.name in values, value: isSecret(spec.name) ? null : (values[spec.name] ?? null), outer: false, sessions: null, required: false }))
const saved = (values: Record<string, string> = {}): Saved => savedOf(variables(values))

const CLASSIFIER = { TALLY_LLM_URL: 'https://llm.example.com', TALLY_LLM_KEY: 'x' }
const GOOGLE = { [DICTATION_KEY]: 'x' }
const OWN = { [DICTATION.recordingMode]: 'own', [DICTATION.url]: 'https://own.example.com/v1', [DICTATION.key]: 'x', [DICTATION.model]: 'whisper-1' }

describe('savedOf', () => {
  it('reads the choices an installation from before the section never wrote', () => {
    const { live, recording } = saved({ ...GOOGLE, ...CLASSIFIER, TALLY_LLM_DICTATION_MODEL: 'listener' })
    expect(live).toMatchObject({ mode: 'google', keySet: true })
    expect(recording).toMatchObject({ mode: 'classifier', keySet: false, models: { classifier: 'listener', own: '' }, classifierReady: true })
  })

  it('has both cards off with nothing set', () => {
    const { live, recording } = saved()
    expect([live.mode, recording.mode]).toEqual(['off', 'off'])
  })
})

describe('a draft over the saved card', () => {
  const own = saved(OWN).recording

  it('is clean until a value differs, and the ends of an address do not count', () => {
    expect(cleanOf(own, {})).toBe(true)
    expect(cleanOf(own, { url: ' https://own.example.com/v1/ ' })).toBe(true)
    expect(cleanOf(own, { url: 'https://other.example.com/v1' })).toBe(false)
    expect(cleanOf(own, { key: 'new' })).toBe(false)
    expect(cleanOf(own, { model: 'whisper-2' })).toBe(false)
    expect(cleanOf(own, { mode: 'off' })).toBe(false)
  })

  it('keeps what was typed for each mode apart, but never carries a key into another mode', () => {
    const typed = { model: 'whisper-2', key: 'new' }
    const there = pickMode(own, typed, 'classifier')
    expect(draftOf(own, there)).toMatchObject({ mode: 'classifier', model: '', key: '' })
    expect(draftOf(own, pickMode(own, there, 'own'))).toMatchObject({ mode: 'own', model: 'whisper-2', key: '' })
  })

  it('sends the fields of its card', () => {
    expect(formOf('recording', own, { key: 'new' }, false)).toEqual({ card: 'recording', mode: 'own', url: 'https://own.example.com/v1', key: 'new', model: 'whisper-1', force: false })
    expect(formOf('live', saved(GOOGLE).live, {}, true)).toEqual({ card: 'live', mode: 'google', key: '', force: true })
  })
})

describe('incomplete', () => {
  it('asks Google for a key, an own server for an address and a model, the classifier for its settings', () => {
    expect(incomplete(saved().live, { mode: 'google' })).toBe(true)
    expect(incomplete(saved().live, { mode: 'google', key: 'x' })).toBe(false)
    expect(incomplete(saved(GOOGLE).live, {})).toBe(false)
    expect(incomplete(saved().recording, { mode: 'own', url: 'https://own.example.com/v1' })).toBe(true)
    expect(incomplete(saved(OWN).recording, {})).toBe(false)
    expect(incomplete(saved().recording, { mode: 'classifier' })).toBe(true)
    expect(incomplete(saved(CLASSIFIER).recording, {})).toBe(false)
    expect(incomplete(saved(CLASSIFIER).recording, { mode: 'off' })).toBe(false)
  })
})

describe('the key', () => {
  it('is kept for the saved address and asked again for a new one', () => {
    const own = saved(OWN).recording
    expect(keyState(own, {})).toBe('kept')
    expect(keyState(own, { url: 'https://other.example.com/v1' })).toBe('newAddress')
    expect(keyState(saved().recording, { mode: 'own' })).toBe('optional')
    expect(keyState(saved().live, { mode: 'google' })).toBe('unset')
    expect(keyState(saved(GOOGLE).live, {})).toBe('kept')
  })

  it('may be removed only from a card saved off', () => {
    const off = saved({ ...GOOGLE, [DICTATION.liveMode]: 'off' }).live
    expect(keptKey(off, {})).toEqual({ kept: true, removable: true })
    expect(keptKey(saved(GOOGLE).live, { mode: 'off' })).toEqual({ kept: true, removable: false })
    expect(keptKey(saved().live, {})).toEqual({ kept: false, removable: false })
  })
})

describe('roleOf', () => {
  it('names the recordings the fallback only while live dictation works', () => {
    const both = saved({ ...GOOGLE, ...CLASSIFIER })
    expect([roleOf('live', both), roleOf('recording', both)]).toEqual(['main', 'fallback'])
    const recordings = saved(CLASSIFIER)
    expect([roleOf('live', recordings), roleOf('recording', recordings)]).toEqual([null, 'main'])
  })

  it('has none for a card that is on but cannot work, and then the browser listens', () => {
    const broken = saved({ [DICTATION.recordingMode]: 'classifier' })
    expect(roleOf('recording', broken)).toBeNull()
    expect(browserOnly(broken)).toBe(true)
    expect(browserOnly(saved(GOOGLE))).toBe(false)
  })
})

describe('modelsRequest', () => {
  it('asks the classifier’s server without an address, and an own one only once it has one', () => {
    expect(modelsRequest(saved(CLASSIFIER).recording, {})).toEqual({ mode: 'classifier', url: '', key: '' })
    expect(modelsRequest(saved().recording, { mode: 'classifier' })).toBeNull()
    expect(modelsRequest(saved().recording, { mode: 'own' })).toBeNull()
    expect(modelsRequest(saved(OWN).recording, { key: 'new' })).toEqual({ mode: 'own', url: 'https://own.example.com/v1', key: 'new' })
  })
})

describe('troubleAt', () => {
  it('stands under the field it is about, or under the only one', () => {
    expect((['silent', 'address', 'failed', 'key', 'quota', 'model'] as const).map((why) => troubleAt('own', why))).toEqual(['url', 'url', 'url', 'key', 'key', 'model'])
    expect(troubleAt('google', 'silent')).toBe('key')
    expect(troubleAt('classifier', 'key')).toBe('model')
  })
})

describe('afterSave', () => {
  it('is the card as the next state will show it', () => {
    const own = saved(OWN).recording
    expect(afterSave(own, { url: 'https://other.example.com/v1/', model: ' whisper-2 ' })).toMatchObject({ mode: 'own', url: 'https://other.example.com/v1', keySet: false, models: { own: 'whisper-2' } })
    expect(afterSave(own, { key: 'new' })).toMatchObject({ keySet: true })
    expect(afterSave(own, { mode: 'off' })).toMatchObject({ mode: 'off', url: 'https://own.example.com/v1', keySet: true, models: { own: 'whisper-1' } })
    expect(afterSave(saved().live, { mode: 'google', key: 'new' })).toMatchObject({ mode: 'google', keySet: true })
  })
})
