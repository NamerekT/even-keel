import { addressOf, classifierSet, keyHolders, liveModeOf, recordingModeOf, type CheckTrouble, type DictationForm, type LiveMode, type ModelsRequest, type RecordingMode, type Variables } from '../../../src/dictation/modes.js'
import { DICTATION, DICTATION_KEY } from '../../../src/secrets/catalog.js'
import type { SecretView } from '../../../src/state.js'

export type CardId = 'live' | 'recording'
export type CardMode = LiveMode | RecordingMode
type Listed = 'classifier' | 'own'
export type FieldId = 'url' | 'key' | 'model'
/** The keys a card can keep. */
export type KeyId = 'google' | 'own'

/** A card as `.env` has it. */
export interface SavedCard {
  mode: CardMode
  url: string
  models: Record<Listed, string>
  keys: Record<KeyId, boolean>
  /** The addresses some card has a key for: a model moved here needs none typed. */
  keyed: string[]
  classifierReady: boolean
  /** The classifier's address, for a model moved from it. */
  classifierUrl: string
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

const OWN: Record<CardId, Record<FieldId, string>> = {
  live: { url: DICTATION.liveUrl, key: DICTATION.liveKey, model: DICTATION.liveModel },
  recording: { url: DICTATION.url, key: DICTATION.key, model: DICTATION.model },
}

/** The variable behind each field of a card's mode. */
export function variablesOf(card: CardId, mode: CardMode): Partial<Record<FieldId, string>> {
  if (mode === 'google') return { key: DICTATION_KEY }
  if (mode === 'classifier') return { model: 'TALLY_LLM_DICTATION_MODEL' }
  return mode === 'own' ? OWN[card] : {}
}

export const MODE_VARIABLE: Record<CardId, string> = { live: DICTATION.liveMode, recording: DICTATION.recordingMode }

export function savedOf(views: readonly SecretView[]): Saved {
  const view = (name: string) => views.find((each) => each.name === name)
  const variables: Variables = { value: (name) => view(name)?.value?.trim() || undefined, set: (name) => view(name)?.set === true }
  const text = (name: string) => variables.value(name) ?? ''
  const card = (id: CardId, mode: CardMode, google: boolean, classifier: string): SavedCard => ({
    mode,
    url: text(OWN[id].url),
    models: { classifier, own: text(OWN[id].model) },
    keys: { google, own: variables.set(OWN[id].key) },
    keyed: keyHolders(variables, id).filter(({ name }) => variables.set(name)).map(({ url }) => url),
    classifierReady: classifierSet(variables),
    classifierUrl: text('TALLY_LLM_URL'),
  })
  return {
    live: card('live', liveModeOf(variables), variables.set(DICTATION_KEY), ''),
    recording: card('recording', recordingModeOf(variables), false, text('TALLY_LLM_DICTATION_MODEL')),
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

/**
 * A model that hears only the other card's way goes there with its address and key, saved in neither card yet (BTN-2380).
 * `stays` is what is left of this card: turned off when it is the saved server that moved, else as it was saved. `null` —
 * there is nothing to move.
 */
export function moveOf(saved: SavedCard, edits: Edits): { goes: Edits; stays: Edits } | null {
  const { mode, url, key, model } = draftOf(saved, edits)
  if (!listed(mode) || model.trim() === '') return null
  const address = mode === 'own' ? url : saved.classifierUrl
  if (address.trim() === '') return null
  return { goes: { mode: 'own', url: address, key, model }, stays: mode === 'own' && cleanOf(saved, edits) ? { mode: 'off' } : {} }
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
  const fields = { url, key, model, force }
  return card === 'live' ? { card, mode: mode as LiveMode, ...fields } : { card, mode: mode as RecordingMode, ...fields }
}

/** Something the check needs is not there yet. */
export function incomplete(saved: SavedCard, edits: Edits): boolean {
  const { mode, url, key, model } = draftOf(saved, edits)
  if (mode === 'google') return !saved.keys.google && key.trim() === ''
  if (mode === 'classifier') return !saved.classifierReady
  return mode === 'own' && (url.trim() === '' || model.trim() === '')
}

/** What a blank key field stands for. */
export function keyState(saved: SavedCard, edits: Edits): 'kept' | 'newAddress' | 'optional' | 'unset' {
  const draft = draftOf(saved, edits)
  if (draft.mode === 'google') return saved.keys.google ? 'kept' : 'unset'
  if (saved.keyed.includes(addressOf(draft.url))) return 'kept'
  return saved.keys.own && !sameAddress(saved, draft) ? 'newAddress' : 'optional'
}

/** The keys a card turned off still has; they are removed only once "Off" is saved. */
export function keptKeys(saved: SavedCard, edits: Edits): { kept: KeyId[]; removable: boolean } {
  const kept = (['google', 'own'] as const).filter((each) => saved.keys[each])
  return { kept, removable: kept.length > 0 && saved.mode === 'off' && cleanOf(saved, edits) }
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
export function modelsRequest(card: CardId, saved: SavedCard, edits: Edits): ModelsRequest | null {
  const { mode, url, key } = draftOf(saved, edits)
  if (mode === 'classifier') return saved.classifierReady ? { card, mode, url: '', key: '' } : null
  return mode === 'own' && url.trim() !== '' ? { card, mode, url: addressOf(url), key: key.trim() } : null
}

const OWN_PLACES: Record<CheckTrouble, FieldId> = { silent: 'url', address: 'url', failed: 'url', key: 'key', quota: 'key', model: 'model', kind: 'model' }

/** The field an answer of the check stands under. */
export function troubleAt(mode: CardMode, why: CheckTrouble): FieldId {
  return mode === 'own' ? OWN_PLACES[why] : mode === 'google' ? 'key' : 'model'
}

/** The card as the next state will show it, for the moment before that state comes. */
export function afterSave(saved: SavedCard, edits: Edits): SavedCard {
  const draft = draftOf(saved, edits)
  const typed = draft.key.trim() !== ''
  if (draft.mode === 'google') return { ...saved, mode: draft.mode, keys: { ...saved.keys, google: saved.keys.google || typed } }
  if (!listed(draft.mode)) return { ...saved, mode: draft.mode }
  const models = { ...saved.models, [draft.mode]: draft.model.trim() }
  if (draft.mode === 'classifier') return { ...saved, mode: draft.mode, models }
  const url = addressOf(draft.url)
  const own = typed || saved.keyed.includes(url)
  return { ...saved, mode: draft.mode, models, url, keys: { ...saved.keys, own }, keyed: own ? [...new Set([url, ...saved.keyed])] : saved.keyed }
}
