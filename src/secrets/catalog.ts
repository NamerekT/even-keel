import { BADGE_SECRET } from '../badge/model.js'

/**
 * Where a variable is written: Even Keel's `.env`, and the `env` of the global `~/.claude/settings.json` sessions read at
 * their start. Packages read the same `.env` through the MCP gateway; a key they should get apart from Even Keel's own
 * would be a variable of its own named in the adapter's `mcpKeys` (`docs/settings.md`).
 */
export type SecretPlace = 'env' | 'sessions'

/** The parts of the service that read the variable. */
export interface SecretReaders {
  tally: boolean
  /** `EVEN_KEEL_TOKEN`: the page's own access token. */
  page: boolean
}

export interface SecretSpec {
  name: string
  /** A secret's value never leaves the service; the others are shown as they are. */
  secret: boolean
  places: SecretPlace[]
  readers: SecretReaders
}

/** The variables of Tally (`tally/`) a user sets: its own Postgres and the classifier. */
const TALLY = [
  'TALLY_DB_HOST',
  'TALLY_DB_PORT',
  'TALLY_DB_NAME',
  'TALLY_WRITER_PASSWORD',
  'TALLY_READER_PASSWORD',
  'TALLY_LLM_URL',
  'TALLY_LLM_KEY',
  'TALLY_LLM_MODEL',
  // The chat microphone's model on the same connection (BTN-1391), read by the service itself.
  'TALLY_LLM_DICTATION_MODEL',
]
/** The Google key of the chat microphone's live dictation (BTN-1532), read by the service itself. */
export const DICTATION_KEY = 'EVEN_KEEL_DICTATION_KEY'
/**
 * The choices of Settings → Dictation and its own servers, for live words (BTN-2380) and for recordings (BTN-2379), read
 * by the service itself. They stand beside the key and not in the database: an address and its key change in one write.
 * `way` and `liveWay` are how a server takes sound, found by the check.
 */
export const DICTATION = {
  liveMode: 'EVEN_KEEL_DICTATION_LIVE_MODE',
  liveUrl: 'EVEN_KEEL_DICTATION_LIVE_URL',
  liveKey: 'EVEN_KEEL_DICTATION_LIVE_KEY',
  liveModel: 'EVEN_KEEL_DICTATION_LIVE_MODEL',
  liveWay: 'EVEN_KEEL_DICTATION_LIVE_WAY',
  recordingMode: 'EVEN_KEEL_DICTATION_RECORDING_MODE',
  url: 'EVEN_KEEL_DICTATION_RECORDING_URL',
  key: 'EVEN_KEEL_DICTATION_RECORDING_KEY',
  model: 'EVEN_KEEL_DICTATION_RECORDING_MODEL',
  way: 'EVEN_KEEL_DICTATION_RECORDING_WAY',
} as const
/** The Postgres of the state database (BTN-2161), read by the service at its start. */
export const STATE_DB = ['EVEN_KEEL_DB_HOST', 'EVEN_KEEL_DB_PORT', 'EVEN_KEEL_DB_NAME', 'EVEN_KEEL_DB_USER', 'EVEN_KEEL_DB_PASSWORD']
export const PAGE_TOKEN = 'EVEN_KEEL_TOKEN'
const PLAIN = /_(URL|WORKSPACE|EMAIL|HOST|PORT|NAME|USER|MODEL|MODE|WAY)$/

/** A name that does not say it holds an address or a login is taken for a secret. */
export const isSecret = (name: string): boolean => !PLAIN.test(name)

/**
 * The `.env` credentials the page's "Access" tab offers: Tally's, dictation's, the state database's, the page
 * token and the README badge's push secret (BTN-915, read by the service itself), each once with all its readers. The
 * trackers' and the CIs' credentials are their profiles' (`src/profiles/`), not variables.
 */
export function secretCatalog(): SecretSpec[] {
  const specs = new Map<string, SecretSpec>()
  const add = (name: string, places: SecretPlace[]): SecretReaders => {
    const spec = specs.get(name) ?? { name, secret: isSecret(name), places: [], readers: { tally: false, page: false } }
    for (const place of places) if (!spec.places.includes(place)) spec.places.push(place)
    specs.set(name, spec)
    return spec.readers
  }
  for (const name of TALLY) add(name, ['env']).tally = true
  for (const name of [DICTATION_KEY, ...Object.values(DICTATION)]) add(name, ['env'])
  for (const name of STATE_DB) add(name, ['env'])
  add(PAGE_TOKEN, ['env']).page = true
  add(BADGE_SECRET, ['env'])
  return [...specs.values()]
}
