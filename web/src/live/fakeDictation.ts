import type { LiveEvent } from '../../../src/dictation/live-model.js'
import { fail, notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { dictationWays, type LiveTalk, type LiveTalkOptions } from './dictation.js'

/** The service's answer to a chat recording (BTN-1391), by the `dictation` parameter. */
export async function fakeDictation(mode: string | null): Promise<{ text: string }> {
  await new Promise((done) => setTimeout(done, mode === 'slow' ? 8_000 : 900))
  if (mode === 'quota') throw fail('dictation.quota', {})
  if (mode === 'failed') throw fail('dictation.failed', {})
  return { text: 'Run npm test on the dev branch and fix the pull request.' }
}

const PHRASES = ['Run npm test in the worktree', 'затем исправь pull request', 'und schreib mir, was noch offen ist']
const WORD_MS = 300
const LAST_MS = 300
const REFUSED_MS = 2_000

/**
 * `?dictation=`: `on` — the service transcribes recordings (`quota` and `failed` refuse them, `slow` answers after
 * 8 s), `off` — it does not; `live` — live dictation (BTN-1532) without a real sound, its words on a timer, with
 * `liveSlow` — the last words after 8 s, `liveQuota` — Google refuses in the middle, `liveKey` — it does not take
 * the key, `liveRecorded` — it refuses and the words come after the stop, `liveLimit` — the ten minutes are over,
 * `liveOwn` — the user's own server fails (BTN-2380), `liveOwnRecorded` — and the words come after the stop.
 */
export function withFakeDictation(state: EvenKeelState, mode: string): void {
  if (!mode.startsWith('live')) {
    state.dictation = mode !== 'off'
    return
  }
  state.dictationLive = true
  dictationWays.microphone = async () => ({ stop: async () => {} })
  dictationWays.open = (options) => fakeTalk(mode, options)
}

function fakeTalk(mode: string, { onEvent }: LiveTalkOptions): LiveTalk {
  const words = PHRASES.flatMap((phrase, at) => phrase.split(' ').map((_, i, all) => ({ at, text: all.slice(0, i + 1).join(' '), last: i + 1 === all.length })))
  const timers: ReturnType<typeof setTimeout>[] = []
  const quiet = () => timers.splice(0).forEach(clearTimeout)
  const later = (ms: number, ...events: Parameters<LiveTalkOptions['onEvent']>[0][]) => timers.push(setTimeout(() => events.forEach(onEvent), ms))
  let open = ''
  let recorded = false

  words.forEach(({ text, last }, i) => {
    timers.push(
      setTimeout(() => {
        open = last ? '' : text
        onEvent({ type: last ? 'final' : 'interim', text })
      }, (i + 1) * WORD_MS),
    )
  })
  const refuse = (event: Exclude<LiveEvent, { type: 'start' }>) =>
    timers.push(
      setTimeout(() => {
        quiet()
        recorded = event.type === 'recorded'
        onEvent(event)
      }, REFUSED_MS),
    )
  if (mode === 'liveQuota') refuse({ type: 'end', notice: notice('dictation.liveQuota', {}) })
  if (mode === 'liveKey') refuse({ type: 'end', notice: notice('dictation.liveKey', {}) })
  if (mode === 'liveRecorded') refuse({ type: 'recorded', notice: notice('dictation.liveQuota', {}) })
  if (mode === 'liveOwn') refuse({ type: 'end', notice: notice('dictation.ownFailed', {}) })
  if (mode === 'liveOwnRecorded') refuse({ type: 'recorded', notice: notice('dictation.ownFailed', {}) })
  if (mode === 'liveLimit') later(REFUSED_MS, { type: 'stopped' }, { type: 'end', notice: notice('dictation.limit', {}) })

  return {
    hear: () => {},
    stop: () => {
      quiet()
      const rest: Exclude<LiveEvent, { type: 'start' }>[] = recorded ? [{ type: 'final', text: 'and what was said after the refusal' }] : open === '' ? [] : [{ type: 'final', text: `${open}.` }]
      later(mode === 'liveSlow' ? 8_000 : recorded ? 900 : LAST_MS, ...rest, { type: 'end' })
    },
    close: quiet,
  }
}
