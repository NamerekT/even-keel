import { notice, type Notice } from '../notice/notice.js'
import type { LineEnd, Voices } from './live-line.js'
import { LIVE_WAYS, ownLine, type Hints, type LiveServer, type LiveWay, type OwnOptions } from './own-line.js'
import type { Rests } from './rests.js'

export interface LiveOwn extends LiveServer {
  /** The dialect the check found; without one it is looked for as the dictation goes. */
  way?: LiveWay
}

/** A phrase ends in a transcription of its own here, not in the last touch to words already shown. */
const PATIENCE = { finalMs: 8_000, quietMs: 0 }
const QUOTA_PAUSE_MS = 60_000
const FAILURE_PAUSE_MS = 5 * 60_000

function noticeOfEnd({ why }: LineEnd): Notice {
  if (why === 'quota') return notice('dictation.ownQuota', {})
  return why === 'key' ? notice('dictation.ownKey', {}) : notice('dictation.ownFailed', {})
}

/** The one model of the user's own server, by its dialect; `found` remembers the dialects of servers saved without a check. */
export function ownVoices(server: LiveOwn, hints: Hints, rests: Rests, found: Map<string, LiveWay>, options?: OwnOptions): Voices {
  const name = `${server.url} ${server.key ?? ''} ${server.model}`
  const known = server.way ?? found.get(name)
  const ways = known === undefined ? [...LIVE_WAYS] : [known]
  let refused: Notice | undefined
  let heard = false
  return {
    spender: 'own-server',
    next: () => {
      const none = refused ?? rests.why(name)
      const way = ways[0]
      if (none !== undefined || way === undefined) return { none: none ?? notice('dictation.ownFailed', {}) }
      return {
        name: `${server.model} (${way})`,
        account: server.model,
        patience: PATIENCE,
        open: (on) => ownLine(server, way, hints, on, options),
        heard: () => {
          heard = true
          found.set(name, way)
        },
        refused: (end) => {
          ways.shift()
          const final = end.why === 'key' || end.why === 'quota' || end.why === 'silent'
          if (!heard && !final && ways.length > 0) return
          refused = noticeOfEnd(end)
          found.delete(name)
          // A key is tried again at the next press: a new one may stand in its place.
          if (end.why !== 'key') rests.rest(name, refused, end.why === 'quota' ? QUOTA_PAUSE_MS : FAILURE_PAUSE_MS)
        },
      }
    },
  }
}
