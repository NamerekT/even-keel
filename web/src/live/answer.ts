import { asNotice, notice, NoticeError } from '../../../src/notice/notice.js'

/** The statuses a proxy answers with while the service behind it is down or restarting. */
const PROXY_DOWN = new Set([502, 503, 504])

/**
 * The failure of a request the page sent: the service's own notice, or `request.noAnswer` for a proxy's bare 502–504
 * (BTN-1847) — the service did not answer, and the request may have done its work before it went. A bare 413 is a
 * proxy's own size limit, under the service's (BTN-2774). Any other bare status keeps the path and status for the log.
 */
export function answerFailure(path: string, status: number, answer: { error?: string; notice?: unknown } | null): NoticeError {
  const own = answer?.notice ?? answer?.error
  if (own !== undefined) return new NoticeError(asNotice(own))
  if (PROXY_DOWN.has(status)) return noAnswer()
  if (status === 413) return new NoticeError(notice('request.proxyTooLarge', {}))
  return new NoticeError(asNotice(`${path} answered ${status}`))
}

/** `fetch` whose lost connection is `request.noAnswer`; an abort goes on as it is. */
export async function reach(path: string, init: RequestInit, send: typeof fetch = fetch): Promise<Response> {
  try {
    return await send(path, init)
  } catch (error) {
    if (error instanceof TypeError) throw noAnswer(error)
    throw error
  }
}

/** The service's JSON answer to a request; throws the failure to show. */
export async function answered<T>(path: string, init: RequestInit): Promise<T> {
  const response = await reach(path, init)
  const body = (await response.json().catch(() => null)) as { notice?: unknown } | null
  if (!response.ok || body === null) throw answerFailure(path.split('?')[0]!, response.status, body)
  return body as T
}

/** The page's error for a request the service did not answer; `dev:fake` throws it for a lost link too (BTN-1893). */
export function noAnswer(cause?: unknown): NoticeError {
  return new NoticeError(notice('request.noAnswer', {}), cause === undefined ? undefined : { cause })
}
