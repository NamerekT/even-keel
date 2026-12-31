import { notice, type Notice } from '../../../src/notice/notice.js'
import type { ApiErrorKind } from '../../../src/sessions/feed.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { ago } from './fakeSessions.js'

/**
 * `?launchError=copilot|model|copilotModel|unknown|long` — ABC-5's session stands on a failed launch (BTN-2734).
 * `launchChain=queued|stopped` — the project's chain is not running; `relaunch=on` — the launch has changed since;
 * `launchLevel=project` — the task has no launch of its own.
 */
export function withFakeLaunchFailure(state: EvenKeelState, params: URLSearchParams): EvenKeelState {
  const mode = params.get('launchError') ?? ''
  const found = FAILURES[mode]
  const lane = state.chain.active[0]
  const session = state.sessions.find((view) => view.task === 'ABC-5')
  if (found === undefined || lane === undefined || session === undefined) return state
  const failed: SessionView = {
    ...session,
    lamp: 'error',
    agent: found.agent,
    model: null,
    effort: null,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextTokens: 0,
    asking: false,
    ask: null,
    waitingFor: null,
    remoteUrl: null,
    remoteOff: 'no-bridge',
    apiErrorKind: found.kind,
    apiError: found.text,
    apiErrorAt: ago(0),
    ...(found.notice === undefined ? {} : { apiErrorNotice: found.notice }),
    ...(params.get('relaunch') === 'on' ? { relaunch: true as const } : {}),
    feed: [
      { at: ago(1), kind: 'prompt', text: 'ABC-5 - Worktree is ready' },
      { at: ago(0), kind: 'error', text: found.text, ...(found.notice === undefined ? {} : { notice: found.notice }) },
    ],
  }
  const where = params.get('launchChain')
  const others = state.chain.queue.filter((project) => project !== lane.project)
  const paused = found.kind === 'model' && found.notice !== undefined && params.get('relaunch') !== 'on'
  const runs = { ...state.runs[lane.project] }
  if (params.get('launchLevel') === 'project') delete runs['ABC-5']
  return {
    ...state,
    runs: { ...state.runs, [lane.project]: runs },
    sessions: state.sessions.map((each) => (each.task === 'ABC-5' ? failed : each)),
    chain: {
      ...state.chain,
      ...(where === null
        ? { active: [{ ...lane, ...(paused && { paused: true, error: found.notice! }), current: { task: 'ABC-5', sessionId: failed.sessionId, since: ago(1) } }, ...state.chain.active.slice(1)] }
        : {
            active: state.chain.active.filter((each) => each.project !== lane.project),
            queue: where === 'queued' ? [...others.slice(0, 1), lane.project, ...others.slice(1)] : others,
          }),
    },
  }
}

interface Failure {
  agent: string
  kind: ApiErrorKind
  text: string
  notice?: Notice
}

const FAILURES: Record<string, Failure | undefined> = {
  copilot: {
    agent: 'opencode',
    kind: 'plan',
    text: 'Forbidden: unauthorized: not licensed to use Copilot',
    notice: notice('account.copilotOff', {}),
  },
  model: {
    agent: 'opencode',
    kind: 'model',
    text: 'The requested model is not supported.',
    notice: notice('chain.modelUnavailable', { model: 'openai/gpt-6.1-sol', agent: 'OpenCode' }),
  },
  copilotModel: {
    agent: 'copilot',
    kind: 'model',
    text: 'The requested model is not supported.',
    notice: notice('copilot.modelUnavailable', { model: 'claude-sonnet-5.5' }),
  },
  unknown: {
    agent: 'codex',
    kind: 'error',
    text: 'unexpected status 422 Unprocessable Entity: the tool schema was rejected',
  },
  long: {
    agent: 'codex',
    kind: 'error',
    text: `unexpected status 422 Unprocessable Entity: ${'{"error":{"message":"Invalid schema for function read_file: the additionalProperties field is required and must be false","type":"invalid_request_error","param":"tools[3].function.parameters"}} '.repeat(3).trim()}`,
  },
}
