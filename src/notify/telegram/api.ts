/** The few shapes of the Bot API (https://core.telegram.org/bots/api) the Telegram channel reads. */
export interface TelegramChat {
  id: number
  type: string
  title?: string
  username?: string
  first_name?: string
  last_name?: string
}

export interface TelegramMessage {
  message_id: number
  chat: TelegramChat
  text?: string
  reply_to_message?: { message_id: number }
}

export interface TelegramPress {
  id: string
  data?: string
  message?: { message_id: number; chat: { id: number } }
}

export interface TelegramUpdate {
  update_id: number
  message?: TelegramMessage
  callback_query?: TelegramPress
}

/** The Bot API said no: `code` is its `error_code` (401 — the token is revoked, 409 — another poller or a webhook). */
export class TelegramError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
  ) {
    super(`Telegram ${code}: ${description}`)
  }
}

export interface TelegramApi {
  call<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T>
}

/** A long poll waits this long on Telegram's side; the request's own timeout is a little longer. */
export const POLL_TIMEOUT_S = 50

/**
 * The Bot API of one bot. The token is only in the address: an error never carries it (`fetch` names no address in
 * its errors), so the log stays free of it.
 */
export function telegramApi(token: string, post: typeof fetch = fetch): TelegramApi {
  return {
    async call<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
      const timeout = AbortSignal.timeout((method === 'getUpdates' ? POLL_TIMEOUT_S + 15 : 20) * 1000)
      const response = await post(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      })
      const answer = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; error_code?: number; description?: string } | null
      if (answer?.ok === true) return answer.result as T
      throw new TelegramError(answer?.error_code ?? response.status, answer?.description ?? `HTTP ${response.status}`)
    },
  }
}
