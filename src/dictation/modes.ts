import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'

/** Who writes the words as they are said. */
export type LiveMode = 'google' | 'own' | 'off'
/** Who hears a finished recording. */
export type RecordingMode = 'classifier' | 'own' | 'off'

/** The variables as the reader has them: the page knows of a secret only that it is set. */
export interface Variables {
  value: (name: string) => string | undefined
  set: (name: string) => boolean
}

export const envVariables = (env: NodeJS.ProcessEnv): Variables => ({ value: (name) => env[name]?.trim() || undefined, set: (name) => Boolean(env[name]?.trim()) })

export const classifierSet = ({ set }: Variables): boolean => set('TALLY_LLM_URL') && set('TALLY_LLM_KEY')

/**
 * The two choices of Settings → Dictation (BTN-2379). An installation from before them has none written: a Google key
 * means live dictation, the classifier's address and key mean recordings through it, as they always did.
 */
export function liveModeOf(variables: Variables): LiveMode {
  const mode = variables.value(DICTATION.liveMode)
  return mode === 'google' || mode === 'own' || mode === 'off' ? mode : variables.set(DICTATION_KEY) ? 'google' : 'off'
}

export function recordingModeOf(variables: Variables): RecordingMode {
  const mode = variables.value(DICTATION.recordingMode)
  return mode === 'classifier' || mode === 'own' || mode === 'off' ? mode : classifierSet(variables) ? 'classifier' : 'off'
}

/** An address as it is compared and saved. */
export const addressOf = (url: string): string => url.trim().replace(/\/+$/, '')

/**
 * The addresses a key is saved for, whichever card has it, by its variable: a model moved from card to card finds its
 * key there (BTN-2380), and a key never goes to another address. `mine` — the card asked for: its key comes first.
 */
export function keyHolders({ value }: Variables, mine: 'live' | 'recording'): { url: string; name: string }[] {
  const holders = { live: [DICTATION.liveUrl, DICTATION.liveKey], recording: [DICTATION.url, DICTATION.key], classifier: ['TALLY_LLM_URL', 'TALLY_LLM_KEY'] }
  const { [mine]: first, ...rest } = holders
  return [first, ...Object.values(rest)].flatMap(([url, name]) => {
    const address = value(url!)
    return address === undefined ? [] : [{ url: addressOf(address), name: name! }]
  })
}

/** What a card of the section sends. A blank key keeps the saved one, for the same address only. */
export type DictationForm =
  | { card: 'live'; mode: LiveMode; url: string; key: string; model: string; force: boolean }
  | { card: 'recording'; mode: RecordingMode; url: string; key: string; model: string; force: boolean }

/** Whose models the field lists: the classifier's own server, or the typed address with the typed key. */
export interface ModelsRequest {
  card: 'live' | 'recording'
  mode: 'classifier' | 'own'
  url: string
  key: string
}

/**
 * Why a check did not pass: `silent` — nobody answers, `address` — someone does, but not a speech server, `failed` — it
 * answers with an error of its own, `model` — the model did not write down what was said, `kind` — it did, but only the
 * way of the other card.
 */
export type CheckTrouble = 'key' | 'silent' | 'address' | 'failed' | 'quota' | 'model' | 'kind'

/** `ms` — how long the words took; without it nothing was checked. */
export type DictationAnswer = { ok: true; ms?: number } | { ok: false; why: CheckTrouble }

/** What says nothing of the settings themselves: they may be saved unchecked. */
export const FORCEABLE: readonly CheckTrouble[] = ['silent', 'failed', 'quota']
