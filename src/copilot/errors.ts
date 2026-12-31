import { notice, type Notice } from '../notice/notice.js'
import type { TranscriptSummary } from '../sessions/transcript.js'
import { lastEvent } from '../codex/turns.js'

export interface TurnError {
  at: string
  text: string
  /** When the turn started: a transcript error from then on is this turn's own. */
  since?: number
}

/** The text of a failed turn that printed nothing readable; `withTurnError` gives it its notice. */
const exitText = (code: number) => `Copilot exited with code ${code}`

/** The first line of the plain text the CLI exits with when nothing signs it in; a list of the ways in follows it. */
const SIGN_IN_REFUSAL = 'Copilot can be authenticated with GitHub using '

/** The first Error line the CLI exits with when it cannot fetch the model list from the Copilot API. */
const MODELS_REFUSAL = 'Error: Failed to load models'

/** Copilot turned off or without a subscription (BTN-2729): the CLI's refusal by policy, and the licence one OpenCode gets. */
const OFF_REFUSAL = /Access denied by policy settings|not licensed to use Copilot/i

export const copilotOffText = (text: string): boolean => OFF_REFUSAL.test(text)

/**
 * stdout also contains JSON events and warnings; a CLI refusal is the Error lines of the plain-text block after the
 * last event, which may go on with advice (EKR-113), and the sign-in refusal, which has no Error line of its own, is
 * told by its first line. The CLI may write its `result` line after either (EKR-275); a failed one with neither is
 * still an error.
 */
export function outputError(output: string): string | undefined {
  const last = lastEvent(output)
  if (last?.exitCode === 0) return undefined
  const exitCode = last?.type === 'result' && typeof last.exitCode === 'number' ? last.exitCode : undefined
  const lines = output.trimEnd().split('\n').map((line) => line.trim())
  const signIn = lines.find((line) => line.startsWith(SIGN_IN_REFUSAL))
  if (signIn !== undefined) return signIn
  if (exitCode !== undefined) lines.splice(lines.findLastIndex((line) => line.startsWith('{')), 1)
  const errors = lines.slice(lines.findLastIndex((line) => line.startsWith('{')) + 1).filter((line) => line.startsWith('Error: '))
  if (errors.length > 0) return errors.join('\n')
  return exitCode === undefined ? undefined : exitText(exitCode)
}

function exitNotice(text: string): Notice | undefined {
  const code = /^Copilot exited with code (-?\d+)$/.exec(text)?.[1]
  return code === undefined ? undefined : notice('copilot.turnFailed', { exitCode: Number(code) })
}

/** The notice of a refusal the user can fix: Copilot off, a model the account cannot use, no sign-in, no way to the API. */
export function refusalNotice(text: string): Notice | undefined {
  if (copilotOffText(text)) return notice('account.copilotOff', {})
  if (text.startsWith(SIGN_IN_REFUSAL)) return notice('copilot.notSignedIn', {})
  if (text.startsWith(MODELS_REFUSAL)) return notice('copilot.apiUnreachable', {})
  const model = /^Error: Model "([^"\r\n]+)" from --model flag is not available\.$/m.exec(text)?.[1]
  return model === undefined ? undefined : notice('copilot.modelUnavailable', { model })
}

/**
 * Why a turn did not start: a refusal the page can fix, a binary `spawn` cannot find (on Windows an npm wrapper on
 * the PATH it does not run), or `failure` with the turn's output or the spawn error.
 */
export function startFailure(failure: Notice, output: string, bin: string, spawnError?: NodeJS.ErrnoException): Notice {
  const refusal = refusalNotice(outputError(output) ?? '')
  if (refusal !== undefined) return refusal
  if (spawnError?.code === 'ENOENT') return notice('copilot.binaryMissing', { bin }, { cause: failure, detail: spawnError.message })
  return { ...failure, detail: output.trim().slice(-500) || spawnError?.message }
}

/**
 * The last turn's refusal supplements a missing or metadata-only transcript, without changing the CLI's files. An
 * error the transcript wrote during that turn stays: its kind says whether a limit is to be waited out.
 */
export function withTurnError(summary: TranscriptSummary, error: TurnError | undefined, feedSize = 30): TranscriptSummary {
  if (error === undefined || (summary.lastActivityAt !== null && Date.parse(summary.lastActivityAt) > Date.parse(error.at))) return summary
  const { at, text, since } = error
  if (summary.apiError !== null && since !== undefined && Date.parse(summary.apiError.at) >= since) return summary
  const diagnostic = refusalNotice(text) ?? exitNotice(text)
  const noted = diagnostic === undefined ? {} : { notice: diagnostic }
  return {
    ...summary,
    firstActivityAt: summary.firstActivityAt ?? at,
    lastActivityAt: at,
    // `plan` holds the account's folder (`PlanHolds`).
    apiError: { kind: copilotOffText(text) ? 'plan' : text.startsWith(SIGN_IN_REFUSAL) ? 'auth' : 'error', at, text, ...noted },
    feed: [...summary.feed, { at, kind: 'error' as const, text, ...noted }].slice(-feedSize),
  }
}
