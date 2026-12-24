import { addressOf, classifierSet, liveModeOf, recordingModeOf, type CheckTrouble, type DictationForm, type LiveMode, type ModelsRequest, type RecordingMode, type Variables } from '../../../src/dictation/modes.js'
import { DICTATION, DICTATION_KEY } from '../../../src/secrets/catalog.js'
import type { SecretView } from '../../../src/state.js'

export type CardId = 'live' | 'recording'
export type CardMode = LiveMode | RecordingMode
type Listed = 'classifier' | 'own'
export type FieldId = 'url' | 'key' | 'model'

/** A card as `.env` has it. */
export interface SavedCard {
  mode: CardMode
  url: string
  models: Record<Listed, string>
  /** The card's own key: Google's, or the own server's. */
  keySet: boolean
  classifierReady: boolean
}

export type Saved = Record<CardId, SavedCard>

/** What was changed over the saved card and not saved yet: the card follows the state in the rest. */
export interface Edits {
  mode?: CardMode
  url?: string
  key?: string
  /** The model of the mode in hand. */
  model?: string
  /** Models typed in the modes left. */
  left?: Partial<Record<Listed, string>>
}

export interface Draft {
  mode: CardMode
  url: string
  key: string
  model: string
}

/** The variable behind each field of a mode. */
export const VARIABLES: Record<Exclude<CardMode, 'off'>, Partial<Record<FieldId, string>>> = {
  google: { key: DICTATION_KEY },
  classifier: { model: 'TALLY_LLM_DICTATION_MODEL' },
  own: { url: DICTATION.url, key: DICTATION.key, model: DICTATION.model },
}

export const MODE_VARIABLE: Record<CardId, string> = { live: DICTATION.liveMode, recording: DICTATION.recordingMode }
export const KEY_VARIABLE: Record<CardId, string> = { live: DICTATION_KEY, recording: DICTATION.key }

export function savedOf(views: readonly SecretView[]): Saved {
  const view = (name: string) => views.find((each) => each.name === name)
  const variables: Variables = { value: (name) => view(name)?.value?.trim() || undefined, set: (name) => view(name)?.set === true }
  const text = (name: string) => variables.value(name) ?? ''
  const classifierReady = classifierSet(variables)
  return {
    live: { mode: liveModeOf(variables), url: '', models: { classifier: '', own: '' }, keySet: variables.set(DICTATION_KEY), classifierReady },
    recording: {
      mode: recordingModeOf(variables),
      url: text(DICTATION.url),
      models: { classifier: text('TALLY_LLM_DICTATION_MODEL'), own: text(DICTATION.model) },
      keySet: variables.set(DICTATION.key),
      classifierReady,
    },
  }
}

const listed = (mode: CardMode): mode is Listed => mode === 'classifier' || mode === 'own'
const savedModel = (saved: SavedCard, mode: CardMode): string => (listed(mode) ? saved.models[mode] : '')

export function draftOf(saved: SavedCard, edits: Edits): Draft {
  const mode = edits.mode ?? saved.mode
  return { mode, url: edits.url ?? saved.url, key: edits.key ?? '', model: edits.model ?? savedModel(saved, mode) }
}

/** Another mode: what was typed in this one waits for the way back, but a key belongs to one server only. */
export function pickMode(saved: SavedCard, edits: Edits, mode: CardMode): Edits {
  const now = edits.mode ?? saved.mode
  if (now === mode) return edits
  const left = { ...edits.left, ...(listed(now) && edits.model !== undefined && { [now]: edits.model }) }
  const model = listed(mode) ? left[mode] : undefined
  return { mode, left, ...(edits.url !== undefined && { url: edits.url }), ...(model !== undefined && { model }) }
}

const sameAddress = (saved: SavedCard, draft: Draft): boolean => addressOf(draft.url) === addressOf(saved.url)

export function cleanOf(saved: SavedCard, edits: Edits): boolean {
  const draft = draftOf(saved, edits)
  if (draft.mode !== saved.mode) return false
  if (draft.mode === 'off') return true
  if (draft.key.trim() !== '') return false
  if (listed(draft.mode) && draft.model.trim() !== savedModel(saved, draft.mode)) return false
  return draft.mode !== 'own' || sameAddress(saved, draft)
}

export function formOf(card: CardId, saved: SavedCard, edits: Edits, force: boolean): DictationForm {
  const { mode, url, key, model } = draftOf(saved, edits)
  return card === 'live' ? { card, mode: mode as LiveMode, key, force } : { card, mode: mode as RecordingMode, url, key, model, force }
}

/** Something the check needs is not there yet. */
export function incomplete(saved: SavedCard, edits: Edits): boolean {
  const { mode, url, key, model } = draftOf(saved, edits)
  if (mode === 'google') return !saved.keySet && key.trim() === ''
  if (mode === 'classifier') return !saved.classifierReady
  return mode === 'own' && (url.trim() === '' || model.trim() === '')
}

/** What a blank key field stands for. */
export function keyState(saved: SavedCard, edits: Edits): 'kept' | 'newAddress' | 'optional' | 'unset' {
  const draft = draftOf(saved, edits)
  if (draft.mode === 'google') return saved.keySet ? 'kept' : 'unset'
  if (!saved.keySet) return 'optional'
  return sameAddress(saved, draft) ? 'kept' : 'newAddress'
}

/** The key a card turned off still has; it is removed only once "Off" is saved. */
export function keptKey(saved: SavedCard, edits: Edits): { kept: boolean; removable: boolean } {
  return { kept: saved.keySet, removable: saved.keySet && saved.mode === 'off' && cleanOf(saved, edits) }
}

/** Whether the saved card can hear at all: a choice may outlive the key or the classifier it stands on. */
const works = (saved: SavedCard): boolean => saved.mode !== 'off' && !incomplete(saved, {})

/** Who hears first; a card that hears nothing has no role. */
export function roleOf(card: CardId, saved: Saved): 'main' | 'fallback' | null {
  if (!works(saved[card])) return null
  return card === 'recording' && works(saved.live) ? 'fallback' : 'main'
}

export const browserOnly = (saved: Saved): boolean => !works(saved.live) && !works(saved.recording)

/** Whose models the field lists; `null` — there is nobody to ask yet. */
export function modelsRequest(saved: SavedCard, edits: Edits): ModelsRequest | null {
  const { mode, url, key } = draftOf(saved, edits)
  if (mode === 'classifier') return saved.classifierReady ? { mode, url: '', key: '' } : null
  return mode === 'own' && url.trim() !== '' ? { mode, url: addressOf(url), key: key.trim() } : null
}

const OWN_PLACES: Record<CheckTrouble, FieldId> = { silent: 'url', address: 'url', failed: 'url', key: 'key', quota: 'key', model: 'model' }

/** The field an answer of the check stands under. */
export function troubleAt(mode: CardMode, why: CheckTrouble): FieldId {
  return mode === 'own' ? OWN_PLACES[why] : mode === 'google' ? 'key' : 'model'
}

/** The card as the next state will show it, for the moment before that state comes. */
export function afterSave(saved: SavedCard, edits: Edits): SavedCard {
  const draft = draftOf(saved, edits)
  const typed = draft.key.trim() !== ''
  if (draft.mode === 'google') return { ...saved, mode: draft.mode, keySet: saved.keySet || typed }
  if (!listed(draft.mode)) return { ...saved, mode: draft.mode }
  const models = { ...saved.models, [draft.mode]: draft.model.trim() }
  if (draft.mode === 'classifier') return { ...saved, mode: draft.mode, models }
  return { ...saved, mode: draft.mode, models, url: addressOf(draft.url), keySet: typed || (saved.keySet && sameAddress(saved, draft)) }
}
