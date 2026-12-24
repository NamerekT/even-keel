import { addressOf, type CheckTrouble, type DictationAnswer, type DictationForm } from '../../../src/dictation/modes.js'
import { DICTATION, DICTATION_KEY } from '../../../src/secrets/catalog.js'
import type { EvenKeelState } from '../../../src/state.js'

type Values = Record<string, string | null>

const LONG_URL = 'https://speech-gateway.internal.engineering.example-company.com:8443/openai/deployments/v1'
const LONG_MODEL = 'vertex_ai/publishers/example/models/universal-multilingual-transcribe-large-v3-turbo-realtime-preview-2026-12'
const NO_CLASSIFIER: Values = { TALLY_LLM_URL: null, TALLY_LLM_KEY: null }
const GOOGLE: Values = { [DICTATION_KEY]: 'x' }
const own = (url: string, model: string): Values => ({ [DICTATION.recordingMode]: 'own', [DICTATION.url]: url, [DICTATION.key]: 'x', [DICTATION.model]: model })

/** What is saved, by `?dictationSaved=`; without it recordings go through the classifier and live dictation is off. */
const SAVED: Record<string, Values> = {
  empty: NO_CLASSIFIER,
  google: { ...GOOGLE, [DICTATION.recordingMode]: 'off' },
  both: GOOGLE,
  own: { ...GOOGLE, ...own('http://192.168.1.20:8000/v1', 'whisper-1') },
  long: own(LONG_URL, LONG_MODEL),
  kept: { ...GOOGLE, ...own('http://192.168.1.20:8000/v1', 'whisper-1'), [DICTATION.liveMode]: 'off', [DICTATION.recordingMode]: 'off' },
  noClassifier: { ...NO_CLASSIFIER, [DICTATION.recordingMode]: 'classifier' },
  outer: own('http://192.168.1.20:8000/v1', 'whisper-1'),
}

const MODELS = ['gpt-live-transcribe', 'gpt-transcribe', 'whisper-1', 'chirp-3', 'voxtral-mini-realtime', 'gemini-3.5-flash-lite', 'claude-haiku-5-5']
const TROUBLES: readonly string[] = ['key', 'silent', 'address', 'failed', 'quota', 'model'] satisfies CheckTrouble[]
const SLOW_MS = 8_000
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

function written(state: EvenKeelState, values: Values, outer = false): EvenKeelState {
  const variables = state.secrets.variables.map((each) => {
    if (!(each.name in values)) return each
    const value = values[each.name] ?? null
    return { ...each, set: value !== null, value: each.secret ? null : value, outer }
  })
  return { ...state, secrets: { ...state.secrets, variables } }
}

export const withFakeDictationSaved = (state: EvenKeelState, saved: string): EvenKeelState => written(state, SAVED[saved] ?? {}, saved === 'outer')

/** `dictation/setup`: `?dictationCheck=` names the trouble every check ends with, `slow` answers after 8 s. */
export async function fakeDictationSetup(form: DictationForm, check: string | null): Promise<DictationAnswer> {
  if (form.mode === 'off' || form.force) return { ok: true }
  await wait(check === 'slow' ? SLOW_MS : 900)
  if (check !== null && TROUBLES.includes(check)) return { ok: false, why: check as CheckTrouble }
  return { ok: true, ms: form.card === 'live' ? 610 : 1_240 }
}

/** The state after a setup that passed. */
export function fakeDictationWritten(state: EvenKeelState, form: DictationForm): EvenKeelState {
  const key = form.key.trim()
  if (form.card === 'live') return written(state, { [DICTATION.liveMode]: form.mode, ...(key !== '' && { [DICTATION_KEY]: key }) })
  const mode = { [DICTATION.recordingMode]: form.mode }
  if (form.mode === 'off') return written(state, mode)
  if (form.mode === 'classifier') return written(state, { ...mode, TALLY_LLM_DICTATION_MODEL: form.model.trim() || null })
  const before = state.secrets.variables.find((each) => each.name === DICTATION.url)?.value ?? ''
  const moved = addressOf(before) !== addressOf(form.url)
  return written(state, { ...mode, [DICTATION.url]: addressOf(form.url), [DICTATION.model]: form.model.trim(), ...(key !== '' ? { [DICTATION.key]: key } : moved && { [DICTATION.key]: null }) })
}

/** `dictation/models`: `?dictationModels=` is how many the server names (7), `slow` — the seven after 8 s. */
export async function fakeDictationModels(mode: string | null): Promise<{ models: string[] }> {
  if (mode === 'slow') await wait(SLOW_MS)
  const count = mode === null || mode === 'slow' ? MODELS.length : Number(mode)
  return { models: Array.from({ length: count }, (_, i) => MODELS[i] ?? `provider-${1 + (i % 9)}/speech-model-${i}`) }
}
