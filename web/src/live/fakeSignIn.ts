import type { SignInCard, SignInPhase } from '../../../src/sessions/signins.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { accountCommand, withAccount } from './fakeAccounts.js'
import { ago, session } from './fakeSessions.js'

const PHASES: readonly string[] = ['out', 'waiting', 'continued', 'restarted', 'failed'] satisfies SignInPhase[]
const TASK = 'ABC-5'
/** The fake's folder of john.doe, the account ABC-5's session runs on. */
const FOLDER = 'global'
const REFUSAL = 'Login expired · Please run /login'

/**
 * `?signin=out|waiting|continued|restarted|failed` (BTN-2024): ABC-5's session was refused its sign-in, its chat's card
 * in that phase. `restarted` and `failed` hold a second refusal, the one after the continue; `continued` and `restarted`
 * the session's answer after it. `&way=token|key|outside` — the folder is no subscription's (BTN-2600).
 */
export function withSignIn(state: EvenKeelState, mode: string | null, way: string | null = null): EvenKeelState {
  if (mode === null || !PHASES.includes(mode)) return state
  const phase = mode as SignInPhase
  const view = state.sessions.find((each) => each.task === TASK)
  if (view === undefined) return state
  const refusedAt = ago(4)
  const again = phase === 'restarted' || phase === 'failed'
  const at = again ? ago(2) : refusedAt
  const refused = phase === 'out' || phase === 'waiting' || phase === 'failed'
  const feed: FeedLine[] = [
    { at: ago(6), kind: 'prompt', text: 'There are many checks left open. Take the most urgent ones first, and tell me where I am needed.' },
    { at: refusedAt, kind: 'error', text: REFUSAL },
    ...(again ? [{ at, kind: 'error' as const, text: REFUSAL }] : []),
    ...(refused ? [] : [{ at: ago(1), kind: 'text' as const, text: 'Taking the most urgent checks first. Starting with the chain order.' }]),
  ]
  const shown: SessionView = {
    ...session(TASK, view.contextTokens, refused ? 'error' : 'working'),
    apiErrorKind: refused ? 'auth' : null,
    apiError: refused ? REFUSAL : null,
    // As live: a folder signed out tells no e-mail (BTN-2116).
    ...(refused && { account: null, folder: FOLDER, apiErrorAt: at }),
    asking: false,
    ask: null,
    waitingFor: null,
    feed,
  }
  const card: SignInCard = { sessionId: shown.sessionId, phase, at, account: FOLDER, agent: shown.agent, ...((way === 'token' || way === 'key' || way === 'outside') && { way }) }
  return { ...state, sessions: state.sessions.map((each) => (each.task === TASK ? shown : each)), signIns: [card] }
}

/** Whether ABC-5's transcript is the sign-in's feed. */
export function signInFeed(mode: string | null): boolean {
  return mode !== null && PHASES.includes(mode)
}

/**
 * `session/signin`: the card waits and the sign-in into its folder starts, its window the accounts page's;
 * `session/signin/cancel`: back to the refusal. Null for any other command.
 */
export function fakeSignInCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'session/signin' && name !== 'session/signin/cancel') return null
  const signIns = state.signIns?.map((card) => {
    if (card.sessionId !== body.sessionId) return card
    if (name === 'session/signin/cancel') return { sessionId: card.sessionId, phase: 'out' as const, at: card.at, account: card.account, agent: card.agent, ...(card.way !== undefined && { way: card.way }) }
    return { ...card, phase: 'waiting' as const, ...(card.way === undefined && { signingIn: true as const }) }
  })
  const next = { ...state, signIns }
  const card = signIns?.find((each) => each.sessionId === body.sessionId)
  if (name === 'session/signin/cancel' || card === undefined || card.way !== undefined) return next
  return withAccount(next, accountCommand(next.account, 'account/renew', { account: card.account }))
}
