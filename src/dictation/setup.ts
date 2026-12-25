import { readFile } from 'node:fs/promises'
import { llmSettings } from '../../tally/src/classify.js'
import { fail } from '../notice/notice.js'
import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'
import { askSpeech, WAYS, type Refusal, type SpeechServer } from './ask.js'
import { checkGoogle } from './google-check.js'
import { checkOwn, type LineCheck, type OwnCheck } from './live-check.js'
import { liveTarget } from './live.js'
import { askModels } from './models.js'
import { addressOf, envVariables, keyHolders, liveModeOf, recordingModeOf, type CheckTrouble, type DictationAnswer, type DictationForm, type ModelsRequest } from './modes.js'
import type { LiveServer } from './own-line.js'
import { promptOf, recordingTarget } from './transcribe.js'

const MODELS_MS = 10_000
/** All three ways together: a model may wake up at its first request. */
const CHECK_MS = 60_000
/** Whether a model that cannot go live hears a recording: asked after a check that has taken its time already. */
const OTHER_WAY_MS = 20_000
/** "Hello world, this is a test.", recorded as a browser records (`webm`) and as live dictation sends it (`wav`). */
const phrase = (kind: 'webm' | 'wav'): Promise<Buffer> => readFile(new URL(`./phrase.${kind}`, import.meta.url))
const WAV_HEAD_BYTES = 44
const spoken = async (): Promise<Buffer> => (await phrase('wav')).subarray(WAV_HEAD_BYTES)
const PHRASE_WORDS = [/hello/i, /world/i, /test/i]
/** A model that hears nothing answers too, and politely: one word of the phrase proves nothing, "Hello!" is its own. */
const heardPhrase = (text: string): boolean => PHRASE_WORDS.filter((word) => word.test(text)).length > 1

type Values = Record<string, string | null>
type Card = DictationForm['card']

export interface DictationSetupDeps {
  /** One write of `.env`; `null` removes a variable. */
  update: (values: Values) => void
  env?: () => NodeJS.ProcessEnv
  request?: typeof fetch
  live?: (key: string, sound: Buffer) => Promise<LineCheck>
  own?: (server: LiveServer, sound: Buffer) => Promise<OwnCheck>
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
  async models({ card, mode, url, key }: ModelsRequest): Promise<string[]> {
    const llm = llmSettings(this.env())
    const server = mode === 'classifier' ? llm : isAddress(url) ? { url: addressOf(url), key: this.keyFor(card, url, key) } : undefined
    if (server === undefined) return []
    const listed = await askModels(server, (...call) => this.request(...call), MODELS_MS)
    return listed.models ?? []
  }

  /** What the variables of the form become, written whole: they may have changed while the check ran. */
  private wanted(form: DictationForm): { values: Values } | { why: CheckTrouble } {
    if (form.card === 'live') {
      const mode = { [DICTATION.liveMode]: form.mode }
      if (form.mode === 'off') return { values: mode }
      if (form.mode === 'own') return this.wantedServer(form, mode)
      const key = form.key.trim() || this.variables().value(DICTATION_KEY)
      return key === undefined ? { why: 'key' } : { values: { ...mode, [DICTATION_KEY]: key } }
    }
    const mode = { [DICTATION.recordingMode]: form.mode }
    if (form.mode === 'off') return { values: mode }
    if (form.mode === 'classifier') return { values: { ...mode, TALLY_LLM_DICTATION_MODEL: form.model.trim() || null } }
    return this.wantedServer(form, mode)
  }

  private wantedServer(form: DictationForm, mode: Values): { values: Values } | { why: CheckTrouble } {
    const names = SERVERS[form.card]
    const model = form.model.trim()
    if (model === '') throw fail('request.required', { field: 'model' })
    if (!isAddress(form.url)) return { why: 'address' }
    const url = addressOf(form.url)
    const saved = this.variables()
    // Another server or model may take sound another way.
    const way: Record<string, null> = saved.value(names.url) === url && saved.value(names.model) === model ? {} : { [names.way]: null }
    return { values: { ...mode, [names.url]: url, [names.key]: this.keyFor(form.card, url, form.key) ?? null, [names.model]: model, ...way } }
  }

  private keyFor(card: Card, url: string, typed: string): string | undefined {
    if (typed.trim() !== '') return typed.trim()
    const variables = this.variables()
    const holder = keyHolders(variables, card).find((each) => each.url === addressOf(url) && variables.set(each.name))
    return holder && variables.value(holder.name)
  }

  private async checkLive(values: Values): Promise<Checked> {
    const target = liveTarget(this.with(values))
    if (target === undefined) throw fail('dictation.off', {})
    if (target.mode === 'google') {
      const result = await (this.deps.live ?? checkGoogle)(target.key, await spoken())
      return result
    }
    const { url, key, model } = target
    const server = { url, model, ...(key === undefined ? {} : { key }) }
    const result = await this.checkOwn(server)
    if (result.ok) return { ok: true, ms: result.ms, found: { [DICTATION.liveWay]: result.way } }
    if (!OTHER_WAY.includes(result.why)) return result
    const recorded = await this.hear({ ...server, ways: WAYS }, OTHER_WAY_MS)
    return { ok: false, why: recorded.heard.ok ? 'kind' : result.why }
  }

  private async checkRecording(mode: 'classifier' | 'own', values: Values): Promise<Checked> {
    const target = recordingTarget(this.with(values))
    if (target === undefined) throw fail('dictation.off', {})
    const server: SpeechServer = mode === 'own' ? { ...target, ways: WAYS } : target
    const { heard, ms } = await this.hear(server, CHECK_MS)
    if (heard.ok) return { ok: true, ms, ...(mode === 'own' ? { found: { [DICTATION.way]: heard.way } } : {}) }
    const why = await this.troubleOf(server, heard.refusals)
    if (why !== 'model') return { ok: false, why }
    const live = await this.checkOwn({ url: server.url, model: server.model, ...(server.key === undefined ? {} : { key: server.key }) })
    return { ok: false, why: live.ok ? 'kind' : why }
  }

  private async checkOwn(server: LiveServer): Promise<OwnCheck> {
    return (this.deps.own ?? ((...call) => checkOwn(...call, { request: (...asked) => this.request(...asked) })))(server, await spoken())
  }

  /** `ms` — the last request's own. */
  private async hear(server: SpeechServer, limit: number) {
    let asked = 0
    const request: typeof fetch = (...call) => {
      asked = Date.now()
      return this.request(...call)
    }
    const recording = { audio: (await phrase('webm')).toString('base64'), format: 'audio/webm', prompt: promptOf(undefined) }
    const heard = await askSpeech(server, recording, { request, signal: AbortSignal.timeout(limit), accept: heardPhrase })
    return { heard, ms: Date.now() - asked }
  }

  private async troubleOf(server: SpeechServer, refusals: readonly Refusal[]): Promise<CheckTrouble> {
    const last = refusals.at(-1)!
    if (last.why === 'network') return 'silent'
    if (last.why === 'status' && (last.status === 401 || last.status === 403)) return 'key'
    if (last.why === 'status' && last.status === 429) return 'quota'
    const { models, page } = await askModels(server, (...call) => this.request(...call), MODELS_MS)
    if (models !== undefined) return 'model'
    const nowhere = (refusal: Refusal) => refusal.why === 'invalid' || (refusal.why === 'status' && (refusal.status === 404 || refusal.status === 405))
    if (page || refusals.every(nowhere)) return 'address'
    return refusals.some((refusal) => refusal.why === 'status' && refusal.status >= 500) ? 'failed' : 'model'
  }

  private save(values: Values): void {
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

  /** The environment as it will be once these are written. */
  private with(values: Values): NodeJS.ProcessEnv {
    return { ...this.env(), ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value ?? undefined])) }
  }

  private request(...call: Parameters<typeof fetch>): Promise<Response> {
    return (this.deps.request ?? fetch)(...call)
  }
}

type Checked = { ok: true; ms: number; found?: Record<string, string> } | { ok: false; why: CheckTrouble }

/** Troubles of the live way alone: the same model may still hear a recording. */
const OTHER_WAY: readonly CheckTrouble[] = ['model', 'failed', 'address']

const SERVERS = {
  live: { url: DICTATION.liveUrl, key: DICTATION.liveKey, model: DICTATION.liveModel, way: DICTATION.liveWay },
  recording: { url: DICTATION.url, key: DICTATION.key, model: DICTATION.model, way: DICTATION.way },
} as const satisfies Record<Card, object>

function isAddress(url: string): boolean {
  if (!URL.canParse(url.trim())) return false
  const { protocol, username, password } = new URL(url.trim())
  // `fetch` takes no login in an address.
  return (protocol === 'http:' || protocol === 'https:') && username === '' && password === ''
}
