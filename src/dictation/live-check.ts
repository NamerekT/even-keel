import type { Line, LineHandlers, LineTrouble } from './live-line.js'
import { LIVE_CHUNK_BYTES } from './live-model.js'
import { LIVE_WAYS, ownLine, type LiveServer, type LiveWay, type OwnOptions } from './own-line.js'

const CHUNK_MS = 100
/** One model: its answer to the setup, the phrase at the speed of speech, the last words. */
const MODEL_MS = 15_000

export type LineCheck = { ok: true; ms: number } | { ok: false; why: LineTrouble }

/**
 * Whether a line writes words down: a short phrase goes to it as the page's sound would, at its speed, and the first
 * words back are the proof. `ms` — from the first sound to them. `deaf` — what it is when it takes sound and is silent.
 */
export function checkLine(open: (on: LineHandlers) => Line, phrase: Buffer, deaf: LineTrouble): Promise<LineCheck> {
  return new Promise((resolve) => {
    let over = false
    let began = 0
    let owed = false
    let sound: NodeJS.Timeout | undefined
    const settle = (result: LineCheck) => {
      if (over) return
      over = true
      clearTimeout(limit)
      clearInterval(sound)
      line.close()
      resolve(result)
    }
    const speak = () => {
      let at = 0
      const next = () => {
        if (at >= phrase.length) {
          clearInterval(sound)
          line.finish()
          owed = line.owes()
          return
        }
        line.hear(phrase.subarray(at, at + LIVE_CHUNK_BYTES))
        at += LIVE_CHUNK_BYTES
      }
      began = Date.now()
      sound = setInterval(next, CHUNK_MS)
      next()
    }
    const words = (text: string) => {
      if (text.trim() !== '') settle({ ok: true, ms: Date.now() - began })
    }
    const limit = setTimeout(() => settle({ ok: false, why: began === 0 ? 'silent' : deaf }), MODEL_MS)
    const line = open({
      ready: () => {
        if (began === 0 && !over) speak()
      },
      interim: words,
      final: (text) => {
        words(text)
        // The whole phrase is written, and there was not a word in it.
        if (owed && !line.owes()) settle({ ok: false, why: deaf })
      },
      usage: () => {},
      leaving: () => {},
      end: ({ why }) => settle({ ok: false, why }),
    })
  })
}

export type OwnCheck = { ok: true; ms: number; way: LiveWay } | { ok: false; why: LineTrouble }

/** What no other dialect would change. */
const FINAL: readonly LineTrouble[] = ['key', 'quota', 'silent']
/** Which of the dialects' troubles tells the most. */
const TELLING: readonly LineTrouble[] = ['failed', 'model', 'address']

/** Whether the user's own server writes words down as they are said, and in which dialect (BTN-2380). */
export async function checkOwn(server: LiveServer, phrase: Buffer, options?: OwnOptions): Promise<OwnCheck> {
  const troubles: LineTrouble[] = []
  for (const way of LIVE_WAYS) {
    const result = await checkLine((on) => ownLine(server, way, { words: [], languages: [] }, on, options), phrase, 'model')
    if (result.ok) return { ...result, way }
    if (FINAL.includes(result.why)) return result
    troubles.push(result.why)
  }
  return { ok: false, why: TELLING.find((each) => troubles.includes(each)) ?? 'failed' }
}
