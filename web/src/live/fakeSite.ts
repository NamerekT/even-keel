import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { SiteHintView } from '../../../src/browser/site-offers.js'
import type { EvenKeelState } from '../../../src/state.js'

const SITE = 'http://localhost:5173'

/** `?site=` (BTN-2225): the marks of ABC's hint of a local site; `other` — seen in another chat, `closed` — closed for good. */
export function withFakeSite(state: EvenKeelState, mode: string): EvenKeelState {
  const offers: SiteHintView['offers'] = mode === 'other' ? { ABC: { place: 'ABC/ABC-1', closed: false } } : mode === 'closed' ? { ABC: { place: null, closed: true } } : {}
  return { ...state, siteHint: { ports: [4747, 4748], offers } }
}

/** A dev server the session started, and its word about it. */
export function fakeSiteLines(ago: (minutes: number) => string): FeedLine[] {
  const command = 'docker compose up -d web && docker compose logs web'
  return [
    { at: ago(0.3), kind: 'tool', tool: 'site-1', name: 'Bash', text: `Bash ${command}`, detail: command, took: 2_400, ended: { failed: false, sites: [SITE] } },
    { at: ago(0.2), kind: 'text', text: `${SITE}/cart` },
  ]
}

/** `siteOffer/see` and `siteOffer/close`, as `SiteOffers` keeps them. */
export function fakeSiteCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'siteOffer/see' && name !== 'siteOffer/close') return null
  const { ports, offers } = state.siteHint ?? { ports: [], offers: {} }
  const project = String(body.project)
  const before = offers[project]
  if (name === 'siteOffer/see' && before !== undefined) return state
  const next = name === 'siteOffer/see' ? { place: String(body.place), closed: false } : { place: before?.place ?? null, closed: true }
  return { ...state, siteHint: { ports, offers: { ...offers, [project]: next } } }
}
