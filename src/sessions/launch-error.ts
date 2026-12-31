/**
 * A session standing on an error of its launch (BTN-2734): the account or the model it runs on refused it, or an error
 * Even Keel does not know. A limit, a temporary refusal and a refused sign-in are not: each has its own way on.
 * The page reads this file too.
 */
import type { Notice } from '../notice/notice.js'
import type { ApiErrorKind, FeedLine } from './feed.js'

export type LaunchErrorKind = 'model' | 'plan' | 'error'

/** The refusals of a model, on which the chain pauses with its task kept (`Handovers.follow`). */
export const isModelRefusal = (code: Notice['code'] | undefined): boolean => code === 'chain.modelUnavailable' || code === 'copilot.modelUnavailable'

/** The error's kind while nobody wrote to the session after it; `undefined` — it stands on no error of its launch. */
export function launchErrorOf(view: { apiErrorKind: ApiErrorKind | null; apiErrorAt?: string; feed: readonly FeedLine[] }): LaunchErrorKind | undefined {
  const { apiErrorKind: kind, apiErrorAt: at, feed } = view
  if (kind !== 'model' && kind !== 'plan' && kind !== 'error') return undefined
  const written = at !== undefined && feed.some((line) => (line.kind === 'prompt' || line.kind === 'answer') && Date.parse(line.at) > Date.parse(at))
  return written ? undefined : kind
}
