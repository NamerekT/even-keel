import { describe, expect, it } from 'vitest'
import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'
import { liveKey } from './live.js'
import { envVariables, liveModeOf, recordingModeOf } from './modes.js'
import { DICTATION_MODEL, recordingTarget } from './transcribe.js'

const CLASSIFIER = { TALLY_LLM_URL: 'https://llm.example.com/v1/', TALLY_LLM_KEY: 'llm-key' }
const OWN = { [DICTATION.recordingMode]: 'own', [DICTATION.url]: 'http://192.0.2.20:8000/v1/', [DICTATION.model]: 'whisper-1' }

describe('the choices of dictation (BTN-2379)', () => {
  it('an installation from before them works as it did: a Google key and the classifier are on', () => {
    const old = { ...CLASSIFIER, [DICTATION_KEY]: 'google-key', TALLY_LLM_DICTATION_MODEL: 'chosen-model' }
    expect([liveModeOf(envVariables(old)), recordingModeOf(envVariables(old))]).toEqual(['google', 'classifier'])
    expect(liveKey(old)).toBe('google-key')
    expect(recordingTarget(old)).toEqual({ url: 'https://llm.example.com/v1', key: 'llm-key', model: 'chosen-model', ways: ['file'], account: 'litellm' })
    expect(recordingTarget(CLASSIFIER)?.model).toBe(DICTATION_MODEL)
  })

  it('with nothing set neither is on', () => {
    expect([liveKey({}), recordingTarget({})]).toEqual([undefined, undefined])
    expect([liveModeOf(envVariables({})), recordingModeOf(envVariables({}))]).toEqual(['off', 'off'])
  })

  it('turned off neither works, whatever keys are kept', () => {
    const off = { ...CLASSIFIER, ...OWN, [DICTATION_KEY]: 'google-key', [DICTATION.liveMode]: 'off', [DICTATION.recordingMode]: 'off' }
    expect([liveKey(off), recordingTarget(off)]).toEqual([undefined, undefined])
  })

  it('an own server goes without a key where none is set, by the way the check found or by all of them', () => {
    expect(recordingTarget({ ...CLASSIFIER, ...OWN })).toEqual({ url: 'http://192.0.2.20:8000/v1', model: 'whisper-1', ways: ['transcriptions', 'audio', 'file'], account: 'own-server' })
    expect(recordingTarget({ ...OWN, [DICTATION.key]: 'own-key', [DICTATION.way]: 'audio' })).toMatchObject({ key: 'own-key', ways: ['audio'] })
  })

  it('a choice that is not filled in is off, not somebody else\'s', () => {
    expect(recordingTarget({ ...CLASSIFIER, [DICTATION.recordingMode]: 'own' })).toBeUndefined()
    expect(recordingTarget({ [DICTATION.recordingMode]: 'classifier' })).toBeUndefined()
  })
})
