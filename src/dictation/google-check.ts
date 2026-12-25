import { googleLine, LIVE_MODELS, type ConnectGoogle } from './google.js'
import { checkLine, type LineCheck } from './live-check.js'

/** Whether live dictation works with this key (BTN-2379). The next model is asked as a dictation asks it, once the one before refuses. */
export async function checkGoogle(key: string, phrase: Buffer, connect?: ConnectGoogle): Promise<LineCheck> {
  let last: LineCheck = { ok: false, why: 'silent' }
  for (const model of LIVE_MODELS) {
    last = await checkLine((on) => googleLine(key, model, [], on, connect), phrase, 'failed')
    if (last.ok || last.why === 'key') return last
  }
  return last
}
