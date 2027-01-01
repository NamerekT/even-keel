import { unaskedDialog } from '../../../src/sessions/needs-reply.js'
import type { SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { inTurn } from '../state.js'

/**
 * `held` — Even Keel stopped the session on a spent allowance and the task waits: its process is gone, the talk is not
 * over (EKR-246). `replaceable` — the chain runs the task, so its panel has "New session" and "Skip".
 */
export function lockReason(session: Pick<SessionView, 'lamp' | 'wake' | 'waitingFor' | 'asking' | 'ask'>, aside: boolean, held = false, replaceable = false): string | null {
  if (inTurn(session)) return t.session.chat.working
  if (session.lamp === 'finished') return held ? t.session.chat.limit : t.session.chat.finished
  if (session.lamp === 'limit') return t.session.chat.limit
  if (session.waitingFor !== null && !session.asking) {
    return replaceable && unaskedDialog(session) ? t.session.chat.leftDialog(session.waitingFor) : t.session.chat.dialog(session.waitingFor)
  }
  return aside ? t.session.chat.aside : null
}
