import type { TelegramApi, TelegramUpdate } from './api.js'

export interface FakeCall {
  method: string
  params: Record<string, unknown>
}

/**
 * The Bot API of one bot for tests: `getUpdates` hands out what `push` queued and otherwise waits for more or the
 * abort; every other call is recorded and answered as Telegram would.
 */
export class FakeTelegram implements TelegramApi {
  readonly calls: FakeCall[] = []
  /** The `offset` of each `getUpdates`. */
  readonly offsets: (number | undefined)[] = []
  /** The next `getUpdates` throw these, one each. */
  readonly failures: Error[] = []
  /** A call of these methods throws it. */
  refuse: ((call: FakeCall) => Error | null) | null = null
  username = 'example_keel_bot'
  private queue: TelegramUpdate[] = []
  private wake: (() => void) | null = null
  private messageId = 100

  push(...updates: TelegramUpdate[]): void {
    this.queue.push(...updates)
    this.wake?.()
  }

  /** The calls of a method, their params. */
  sent(method: string): Record<string, unknown>[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.params)
  }

  async call<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    if (method === 'getUpdates') return (await this.updates(params, signal)) as T
    const call = { method, params }
    this.calls.push(call)
    const refused = this.refuse?.(call) ?? null
    if (refused !== null) throw refused
    if (method === 'getMe') return { id: 1, is_bot: true, username: this.username } as T
    if (method === 'sendMessage') return { message_id: this.messageId++, chat: { id: params.chat_id } } as T
    return true as T
  }

  private async updates(params: Record<string, unknown>, signal?: AbortSignal): Promise<TelegramUpdate[]> {
    this.offsets.push(params.offset as number | undefined)
    const failure = this.failures.shift()
    if (failure !== undefined) throw failure
    while (this.queue.length === 0) {
      if (signal?.aborted) throw new Error('aborted')
      await new Promise<void>((resolve) => {
        this.wake = resolve
        signal?.addEventListener('abort', () => resolve(), { once: true })
      })
      this.wake = null
    }
    return this.queue.splice(0)
  }
}

/** Lets the pollers run what is queued: a few turns of the event loop. */
export const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve))
}
