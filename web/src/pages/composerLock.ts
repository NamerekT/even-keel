import { unaskedDialog } from '../../../src/sessions/needs-reply.js'
import { reachedByRemote } from '../../../src/sessions/remote.js'
import type { SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { inTurn } from '../state.js'

/** A CLI dialog with no question on the page: the chat has nothing to answer it with. */
function shutByDialog<S extends Pick<SessionView, 'waitingFor' | 'asking'>>(session: S): session is S & { waitingFor: string } {
  return session.waitingFor !== null && !session.asking
}

/**
 * `held` — Even Keel stopped the session on a spent allowance and the task waits: its process is gone, the talk is not
 * over (EKR-246). `replaceable` — the chain runs the task, so its panel has "New session" and "Skip".
 */
export function lockReason(session: Pick<SessionView, 'lamp' | 'wake' | 'waitingFor' | 'asking' | 'ask' | 'remoteUrl' | 'remoteOff'>, aside: boolean, held = false, replaceable = false): string | null {
  if (inTurn(session)) return t.session.chat.working
  if (session.lamp === 'finished') return held ? t.session.chat.limit : t.session.chat.finished
  if (session.lamp === 'limit') return t.session.chat.limit
  const remote = reachedByRemote(session)
  if (shutByDialog(session)) {
    return replaceable && unaskedDialog(session) ? t.session.chat.leftDialog(session.waitingFor, remote) : t.session.chat.dialog(session.waitingFor, remote)
  }
  return aside ? t.session.chat.aside(remote) : null
}

/** The task panel's line for a session with no Remote Control link; at a dialog that shuts the chat it sends nobody there. */
export function remoteMissingLine(session: Pick<SessionView, 'waitingFor' | 'asking' | 'remoteOff'>): string {
  const off = session.remoteOff ?? 'no-bridge'
  const needsSignIn = off === 'api-key' || off === 'long-token'
  return needsSignIn && !shutByDialog(session) ? `${t.session.remote[off]} ${t.session.remoteAnswer}` : t.session.remote[off]
}
