import { setTimeout as sleep } from 'node:timers/promises'
import { POLL_TIMEOUT_S, type TelegramApi, type TelegramUpdate } from './api.js'

/** A failed poll waits this long, doubled each time up to `RETRY_MOST_MS`. */
export const RETRY_FIRST_MS = 2_000
export const RETRY_MOST_MS = 5 * 60_000

export interface PollerDeps {
  /** One update; an error is logged and the poll goes on. */
  update: (update: TelegramUpdate) => Promise<void>
  /** The next update's id, kept over a restart: an update handled is not handled again. */
  offset: (offset: number) => void
  /** A poll failed (the error) or worked again (`null`). */
  failed: (error: unknown) => void
  log: (line: string) => void
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

/**
 * One bot's long poll (`getUpdates`, BTN-2034): the hub needs no outside address. Telegram keeps the updates not
 * taken for 24 hours; the offset taken is confirmed by the next call.
 */
export class TelegramPoller {
  private readonly abort = new AbortController()
  private running: Promise<void> | null = null

  constructor(
    private readonly api: TelegramApi,
    private next: number | undefined,
    private readonly deps: PollerDeps,
  ) {}

  start(): void {
    this.running ??= this.run()
  }

  /** Stops the poll; the call in flight is aborted. */
  async stop(): Promise<void> {
    this.abort.abort()
    await this.running
  }

  /** The next update's id: a connection's poller hands it on to its channel's. */
  get offset(): number | undefined {
    return this.next
  }

  private async run(): Promise<void> {
    const { signal } = this.abort
    let retry = RETRY_FIRST_MS
    while (!signal.aborted) {
      let updates: TelegramUpdate[]
      try {
        const params = { timeout: POLL_TIMEOUT_S, allowed_updates: ['message', 'callback_query'], ...(this.next === undefined ? {} : { offset: this.next }) }
        updates = await this.api.call<TelegramUpdate[]>('getUpdates', params, signal)
        retry = RETRY_FIRST_MS
        this.deps.failed(null)
      } catch (error) {
        if (signal.aborted) return
        this.deps.failed(error)
        await this.wait(retry, signal)
        retry = Math.min(retry * 2, RETRY_MOST_MS)
        continue
      }
      for (const update of updates) {
        if (signal.aborted) return
        this.next = update.update_id + 1
        try {
          await this.deps.update(update)
        } catch (error) {
          this.deps.log(`notify: a Telegram update was not handled: ${error instanceof Error ? error.message : String(error)}`)
        }
        this.deps.offset(this.next)
      }
    }
  }

  private async wait(ms: number, signal: AbortSignal): Promise<void> {
    if (this.deps.wait !== undefined) return this.deps.wait(ms, signal)
    await sleep(ms, undefined, { signal }).catch(() => undefined)
  }
}
