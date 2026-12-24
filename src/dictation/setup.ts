import { readFile } from 'node:fs/promises'
import { llmSettings } from '../../tally/src/classify.js'
import { fail } from '../notice/notice.js'
import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'
import { askSpeech, authorizationOf, WAYS, type Refusal, type SpeechServer } from './ask.js'
import { checkGoogle, type LiveCheck } from './google-check.js'
import { addressOf, envVariables, liveModeOf, recordingModeOf, type CheckTrouble, type DictationAnswer, type DictationForm, type ModelsRequest } from './modes.js'
import { promptOf, recordingTarget } from './transcribe.js'

const MODELS_MS = 10_000
/** All three ways together: a model may wake up at its first request. */
const CHECK_MS = 60_000
/** "Hello world, this is a test.", recorded as a browser records (`webm`) and as live dictation sends it (`wav`). */
const phrase = (kind: 'webm' | 'wav'): Promise<Buffer> => readFile(new URL(`./phrase.${kind}`, import.meta.url))
const WAV_HEAD_BYTES = 44
const PHRASE_WORDS = [/hello/i, /world/i, /test/i]
/** A model that hears nothing answers too, and politely: one word of the phrase proves nothing, "Hello!" is its own. */
const heardPhrase = (text: string): boolean => PHRASE_WORDS.filter((word) => word.test(text)).length > 1

export interface DictationSetupDeps {
  /** One write of `.env`; `null` removes a variable. */
  update: (values: Record<string, string | null>) => void
  env?: () => NodeJS.ProcessEnv
  request?: typeof fetch
  live?: (key: string, sound: Buffer) => Promise<LiveCheck>
}

/**
 * Settings → Dictation (BTN-2379): a card is checked with a real phrase, then written at once; what fails the check
 * changes nothing. A saved key goes only to the address it was saved with.
 */
export class DictationSetup {
  constructor(private readonly deps: DictationSetupDeps) {}

  async apply(form: DictationForm): Promise<DictationAnswer> {
    const wanted = this.wanted(form)
    if ('why' in wanted) return { ok: false, why: wanted.why }
    if (form.mode === 'off' || form.force) {
      this.save(wanted.values)
      return { ok: true }
    }
    const result = form.card === 'live' ? await this.checkLive(wanted.values) : await this.checkRecording(form.mode, wanted.values)
    if (!result.ok) return result
    this.save({ ...wanted.values, ...result.found })
    return { ok: true, ms: result.ms }
  }

  /** The models the server names, for the field's list; none — the name is typed. */
  async models({ mode, url, key }: ModelsRequest): Promise<string[]> {
    const llm = llmSettings(this.env())
    const server = mode === 'classifier' ? llm : isAddress(url) ? { url: addressOf(url), key: this.keyFor(url, key) } : undefined
    if (server === undefined) return []
    const listed = await this.list(server)
    return listed.models ?? []
  }

  /** What the variables of the form become, written whole: they may have changed while the check ran. */
  private wanted(form: DictationForm): { values: Record<string, string | null> } | { why: CheckTrouble } {
    if (form.card === 'live') {
      if (form.mode === 'off') return { values: { [DICTATION.liveMode]: 'off' } }
      const key = form.key.trim() || this.variables().value(DICTATION_KEY)
      return key === undefined ? { why: 'key' } : { values: { [DICTATION.liveMode]: 'google', [DICTATION_KEY]: key } }
    }
    const mode = { [DICTATION.recordingMode]: form.mode }
    if (form.mode === 'off') return { values: mode }
    if (form.mode === 'classifier') return { values: { ...mode, TALLY_LLM_DICTATION_MODEL: form.model.trim() || null } }
    const model = form.model.trim()
    if (model === '') throw fail('request.required', { field: 'model' })
    if (!isAddress(form.url)) return { why: 'address' }
    const url = addressOf(form.url)
    const saved = this.variables()
    // Another server or model may take sound another way.
    const way: Record<string, null> = saved.value(DICTATION.url) === url && saved.value(DICTATION.model) === model ? {} : { [DICTATION.way]: null }
    return { values: { ...mode, [DICTATION.url]: url, [DICTATION.key]: this.keyFor(url, form.key) ?? null, [DICTATION.model]: model, ...way } }
  }

  private keyFor(url: string, typed: string): string | undefined {
    const { value } = this.variables()
    const saved = value(DICTATION.url)
    return typed.trim() || (saved !== undefined && addressOf(saved) === addressOf(url) ? value(DICTATION.key) : undefined)
  }

  private async checkLive(values: Record<string, string | null>): Promise<Checked> {
    const sound = (await phrase('wav')).subarray(WAV_HEAD_BYTES)
    return (this.deps.live ?? checkGoogle)(values[DICTATION_KEY]!, sound)
  }

  private async checkRecording(mode: 'classifier' | 'own', values: Record<string, string | null>): Promise<Checked> {
    const filled = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value ?? undefined]))
    const target = recordingTarget({ ...this.env(), ...filled })
    if (target === undefined) throw fail('dictation.off', {})
    const server: SpeechServer = mode === 'own' ? { ...target, ways: WAYS } : target
    let asked = 0
    const request: typeof fetch = (...call) => {
      asked = Date.now()
      return this.request(...call)
    }
    const recording = { audio: (await phrase('webm')).toString('base64'), format: 'audio/webm', prompt: promptOf(undefined) }
    const heard = await askSpeech(server, recording, { request, signal: AbortSignal.timeout(CHECK_MS), accept: heardPhrase })
    if (!heard.ok) return { ok: false, why: await this.troubleOf(server, heard.refusals) }
    return { ok: true, ms: Date.now() - asked, ...(mode === 'own' ? { found: { [DICTATION.way]: heard.way } } : {}) }
  }

  private async troubleOf(server: SpeechServer, refusals: readonly Refusal[]): Promise<CheckTrouble> {
    const last = refusals.at(-1)!
    if (last.why === 'network') return 'silent'
    if (last.why === 'status' && (last.status === 401 || last.status === 403)) return 'key'
    if (last.why === 'status' && last.status === 429) return 'quota'
    const { models, page } = await this.list(server)
    if (models !== undefined) return 'model'
    const nowhere = (refusal: Refusal) => refusal.why === 'invalid' || (refusal.why === 'status' && (refusal.status === 404 || refusal.status === 405))
    if (page || refusals.every(nowhere)) return 'address'
    return refusals.some((refusal) => refusal.why === 'status' && refusal.status >= 500) ? 'failed' : 'model'
  }

  /** `page` — a page of a site answered in place of a list. */
  private async list({ url, key }: { url: string; key?: string | undefined }): Promise<{ models?: string[]; page?: boolean }> {
    let response: Response
    let text: string
    try {
      response = await this.request(`${url}/models`, { headers: authorizationOf(key), signal: AbortSignal.timeout(MODELS_MS) })
      text = await response.text()
    } catch {
      return {}
    }
    if (!response.ok) return {}
    try {
      const data = (JSON.parse(text) as { data?: unknown } | null)?.data
      if (!Array.isArray(data)) return {}
      return { models: [...new Set(data.map((each: { id?: unknown } | null) => each?.id).filter((id) => typeof id === 'string'))] }
    } catch {
      return { page: true }
    }
  }

  private save(values: Record<string, string | null>): void {
    const now = this.variables()
    const same = (name: string, value: string | null) => {
      // An installation from before the section has no choice written: it stays so until the choice changes.
      if (name === DICTATION.liveMode) return liveModeOf(now) === value
      if (name === DICTATION.recordingMode) return recordingModeOf(now) === value
      return (now.value(name) ?? null) === value
    }
    const changed = Object.entries(values).filter(([name, value]) => !same(name, value))
    if (changed.length > 0) this.deps.update(Object.fromEntries(changed))
  }

  private variables() {
    return envVariables(this.env())
  }

  private env(): NodeJS.ProcessEnv {
    return (this.deps.env ?? (() => process.env))()
  }

  private request(...call: Parameters<typeof fetch>): Promise<Response> {
    return (this.deps.request ?? fetch)(...call)
  }
}

type Checked = { ok: true; ms: number; found?: Record<string, string> } | { ok: false; why: CheckTrouble }

function isAddress(url: string): boolean {
  if (!URL.canParse(url.trim())) return false
  const { protocol, username, password } = new URL(url.trim())
  // `fetch` takes no login in an address.
  return (protocol === 'http:' || protocol === 'https:') && username === '' && password === ''
}
