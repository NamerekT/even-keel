import { LIVE_CHUNK_BYTES, LIVE_RATE } from './live-model.js'
import { connectGoogle, LIVE_MODELS, refusalOf, setupOf, type Upstream, type UpstreamHandlers } from './live.js'
import type { CheckTrouble } from './modes.js'

const CHUNK_MS = 100
/** One model: its answer to the setup, the phrase at the speed of speech, the last words. */
const MODEL_MS = 15_000
/** What a socket that never reached Google closes with. */
const LOST = 1006

export type LiveCheck = { ok: true; ms: number } | { ok: false; why: CheckTrouble }

/**
 * Whether live dictation works with this key (BTN-2379): a short phrase goes to Google as the page's sound would, at
 * its speed, and the first words back are the proof. `ms` — from the first sound to them. The next model is asked as a
 * dictation asks it, once the one before refuses.
 */
export async function checkGoogle(key: string, phrase: Buffer, connect: (key: string, on: UpstreamHandlers) => Upstream = connectGoogle): Promise<LiveCheck> {
  let last: LiveCheck = { ok: false, why: 'silent' }
  for (const model of LIVE_MODELS) {
    last = await checkModel(key, model, phrase, connect)
    if (last.ok || last.why === 'key') return last
  }
  return last
}

function checkModel(key: string, model: string, phrase: Buffer, connect: (key: string, on: UpstreamHandlers) => Upstream): Promise<LiveCheck> {
  return new Promise((resolve) => {
    let over = false
    let began = 0
    let sound: NodeJS.Timeout | undefined
    const settle = (result: LiveCheck) => {
      if (over) return
      over = true
      clearTimeout(limit)
      clearInterval(sound)
      upstream.close()
      resolve(result)
    }
    const speak = () => {
      let at = 0
      const next = () => {
        if (at >= phrase.length) {
          clearInterval(sound)
          upstream.send({ realtimeInput: { audioStreamEnd: true } })
          return
        }
        upstream.send({ realtimeInput: { audio: { data: phrase.subarray(at, at + LIVE_CHUNK_BYTES).toString('base64'), mimeType: `audio/pcm;rate=${LIVE_RATE}` } } })
        at += LIVE_CHUNK_BYTES
      }
      began = Date.now()
      sound = setInterval(next, CHUNK_MS)
      next()
    }
    const limit = setTimeout(() => settle({ ok: false, why: began === 0 ? 'silent' : 'failed' }), MODEL_MS)
    const upstream = connect(key, {
      open: () => upstream.send(setupOf(model, [])),
      message: ({ setupComplete, serverContent }) => {
        if (setupComplete !== undefined && began === 0) speak()
        const words = serverContent?.interimInputTranscription?.text ?? serverContent?.inputTranscription?.text ?? ''
        if (words.trim() !== '') settle({ ok: true, ms: Date.now() - began })
      },
      close: (code, reason) => settle({ ok: false, why: troubleOf(code, reason) }),
    })
  })
}

function troubleOf(code: number, reason: string): CheckTrouble {
  const { code: why } = refusalOf(reason).why
  if (why === 'dictation.liveKey') return 'key'
  if (why === 'dictation.liveQuota') return 'quota'
  return code === LOST ? 'silent' : 'failed'
}
