// `?chain=` states of what ABC-5's session shows while it leads the lane.
import type { MergeFact } from '../../../src/chain/model.js'
import { notice } from '../../../src/notice/notice.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import type { ActiveChainView, EvenKeelState, SessionView } from '../../../src/state.js'
import { fakeAsk, fakeMailbox, FAKE_UNSAVED_ASK } from './fakeChat.js'
import { ago, session } from './fakeSessions.js'

/** The session ended its turn on the model's or the API's error. */
export function withModelError(state: EvenKeelState, params: URLSearchParams, active: ActiveChainView | undefined, contextTokens: number): EvenKeelState {
  if (['apiError', 'apiRetry', 'transient', 'streamError', 'modelError'].includes(params.get('chain') ?? '') && active) {
    const agent = params.get('agent') ?? 'codex'
    const transient = params.get('chain') === 'transient'
    const modelError = params.get('chain') === 'modelError'
    const diagnostic = modelError ? notice('chain.modelUnavailable', { model: 'openai/gpt-6.1-sol' }) : params.get('chain') === 'streamError' ? notice('opencode.streamError', {}) : undefined
    const error = transient || params.get('chain') === 'apiRetry' ? 'The model is at capacity. Try again later.' : 'The requested model is not supported.'
    const failed: SessionView = {
      ...session('ABC-5', contextTokens, params.get('chain') === 'apiRetry' ? 'working' : transient || modelError ? 'waiting' : 'error'),
      agent: ['claude', 'codex', 'opencode', 'copilot'].includes(agent) ? agent : 'codex',
      model: null,
      effort: null,
      apiErrorKind: modelError ? 'model' : transient || params.get('chain') === 'apiRetry' ? 'transient' : 'error',
      apiError: error,
      ...(diagnostic === undefined ? {} : { apiErrorNotice: diagnostic }),
      asking: false,
      ask: null,
      waitingFor: null,
      feed: [
        { at: ago(2), kind: 'text', text: 'Checking the chain order before the next edit.' },
        { at: ago(1), kind: 'tool', text: 'Read src/chain/order.ts' },
        { at: ago(0), kind: 'error', text: error, ...(diagnostic === undefined ? {} : { notice: diagnostic }) },
      ],
      remoteUrl: null,
      remoteOff: 'no-bridge',
    }
    state.sessions = state.sessions.map((each) => each.task === 'ABC-5' ? failed : each)
    const limit = transient ? { at: ago(0), account: failed.account, resetsAt: new Date(Date.now() + 15 * 60_000).toISOString(), lastReplyAt: ago(1), then: 'resume' as const, acted: null } : undefined
    state.chain.active = [{ ...active, ...(modelError && { paused: true, error: diagnostic! }), current: { task: 'ABC-5', sessionId: failed.sessionId, since: ago(42), ...(limit === undefined ? {} : { limit }) } }]
  }
  return state
}

/** A limit, a question, an answer, a cut-off turn, mail, a startup dialog, silence and background commands. */
export function withSessionState(state: EvenKeelState, params: URLSearchParams, active: ActiveChainView | undefined, contextTokens: number): EvenKeelState {
  if (params.get('chain') === 'restart' && active) {
    const stalled: SessionView = {
      ...session('ABC-5', contextTokens, 'limit'),
      apiError: 'Usage limit reached: Claude Code told the session to wrap up the turn',
      remoteUrl: null,
      remoteOff: 'lost',
    }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? stalled : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: stalled.sessionId, since: ago(42) } }]
  }
  if ((params.get('chain') === 'relaying' || params.get('chain') === 'resuming') && active) {
    const limited = session('ABC-5', contextTokens, 'limit')
    const move = params.get('chain') === 'resuming' ? 'resume' : 'relay'
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? limited : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: limited.sessionId, since: ago(42), starting: ago(0), move } }]
  }
  if ((params.get('chain') === 'ask' || params.get('chain') === 'unsaved') && active) {
    const waiting = session('ABC-5', contextTokens, 'waiting')
    const asking: SessionView =
      params.get('chain') === 'ask'
        // `ask=left` — a permission dialog whose hook gave up, the question gone from the page (BTN-2772).
        ? { ...waiting, ask: fakeAsk(params.get('ask')), ...(params.get('ask') === 'permission' && { waitingFor: 'permission prompt' }), ...(params.get('ask') === 'left' && { waitingFor: 'permission prompt', ask: null, asking: false }) }
        : { ...waiting, waitingFor: 'input needed', ask: FAKE_UNSAVED_ASK }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? asking : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: asking.sessionId, since: ago(42) } }]
  }
  // A turn that ended on an answer without the `NO CHANGES:` mark: "Accept as answer" (BTN-885).
  if (params.get('chain') === 'answered' && active) {
    const base = session('ABC-5', contextTokens, 'waiting')
    const answered: SessionView = { ...base, waitingFor: null, asking: false, ask: null, feed: [...base.feed, { at: ago(0), kind: 'text', text: 'Both formats are supported; details are in the task description.' }] }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? answered : each))
    // Without the landing's check the turn would read as merging for `MERGE_CHECK_MS`.
    const merge: MergeFact = { session: answered.sessionId, state: 'unmerged', at: ago(0), lastReply: null }
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: answered.sessionId, since: ago(42), merge } }]
  }
  // An OpenCode turn a restart of the service broke off after an edit: the row's line and the chat's "Continue" (BTN-1966).
  if (params.get('chain') === 'cutOff' && active) {
    const base = session('ABC-5', contextTokens, 'waiting')
    const cut: SessionView = { ...base, agent: 'opencode', model: null, effort: null, waitingFor: null, asking: false, ask: null, cutOff: true, lastActivityAt: ago(4), feed: [...base.feed, { at: ago(4), kind: 'tool', text: 'Edit src/chain/order.ts' }] }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? cut : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: cut.sessionId, since: ago(42) } }]
  }
  if ((params.get('chain') === 'mail' || params.get('chain') === 'steer') && active) {
    const working = session('ABC-5', contextTokens)
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? working : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: working.sessionId, since: ago(42) } }]
    const box = params.get('chain') === 'mail' ? fakeMailbox('ABC-5', working.sessionId, Date.now(), params.get('mail')) : { listens: true, steers: true, mail: [] }
    state.mailbox = { [working.sessionId]: box }
  }
  if (params.get('chain') === 'dialog' && active) {
    const wedged: SessionView = {
      ...session('ABC-5', 0, 'waiting'),
      waitingFor: null,
      startupDialog: 'approve 1 new project MCP server (example) — attach to respond',
      lastActivityAt: null,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      stage: null,
      action: null,
      feed: [],
      cache: null,
      remoteUrl: null,
      remoteOff: 'no-bridge',
    }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? wedged : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: wedged.sessionId, since: ago(6) } }]
  }
  if (params.get('chain')?.startsWith('silent') && active) {
    const since = ago(params.get('chain') === 'silent-short' ? 1 : 6)
    const base = session('ABC-5', contextTokens, 'working')
    const feed = base.feed.filter((line) => line.at <= since)
    const quiet: SessionView = { ...base, silentSince: since, lastActivityAt: since, waitingFor: null, feed, action: feed.at(-1) ?? null }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? quiet : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: quiet.sessionId, since: ago(80) } }]
  }
  // A turn that ended while its background command runs (BTN-960); `background-hung` — past the hour without a line.
  if (params.get('chain')?.startsWith('background') && active) {
    const since = ago(params.get('chain') === 'background-hung' ? 70 : 12)
    const base = session('ABC-5', contextTokens, 'working')
    const feed = base.feed.filter((line) => line.at <= since)
    const hangsAt = new Date(Date.parse(since) + 60 * 60_000).toISOString()
    const waits: SessionView = { ...base, lastActivityAt: since, feed, action: feed.at(-1) ?? null, background: { command: 'npm run test:e2e -- --reporter=dot', hangsAt } }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? waits : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: waits.sessionId, since: ago(80) } }]
  }
  // A turn that ended with an alarm the session set itself (BTN-2462).
  if (params.get('chain') === 'asleep' && active) {
    const since = ago(8)
    const base = session('ABC-5', contextTokens, 'working')
    const feed: SessionView['feed'] = [...base.feed.filter((line) => line.at <= since), { at: since, kind: 'text', text: 'The limit resets soon. I go on by myself then: nothing is needed from you.' }]
    const asleep: SessionView = { ...base, lastActivityAt: since, waitingFor: null, feed, action: feed.at(-1) ?? null, wake: { at: ago(-24) } }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? asleep : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: asleep.sessionId, since: ago(80) } }]
  }
  if (params.get('chain') === 'hung' && active) {
    const hung: SessionView = { ...session('ABC-5', contextTokens, 'waiting'), agent: OPENCODE, waitingFor: null, hungSince: ago(35), lastActivityAt: ago(35) }
    state.sessions = state.sessions.map((each) => (each.task === 'ABC-5' ? hung : each))
    state.chain.active = [{ ...active, current: { task: 'ABC-5', sessionId: hung.sessionId, since: ago(80) } }]
  }
  return state
}
