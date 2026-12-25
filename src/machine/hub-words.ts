import { mailRouteOf } from '../link/hooks.js'
import type { MachineEnd } from '../link/machine.js'
import type { MachineStore } from '../link/machine-store.js'
import type { HookAnswer, HookRequest } from '../link/protocol.js'
import { HUB_MAIL_EVENT } from './runner.js'

/**
 * The words that came with an allowed call (BTN-1931), on their way from a machine elsewhere to the hub's mailbox. The
 * call goes on at once, and its next mail hook could ask the hub ahead of them and go on without them, so a session's
 * mail request waits until the hub took its words (BTN-2360).
 */
export class HubWords {
  /** By session: the number of its last words in the outbox; `undefined` — they were not kept. */
  private readonly sent = new Map<string, Promise<number | undefined>>()

  constructor(
    private readonly end: Pick<MachineEnd, 'emit' | 'flushed' | 'hook'>,
    private readonly store: Pick<MachineStore, 'eventsAfter'>,
    private readonly log: (line: string) => void,
  ) {}

  send(task: string, sessionId: string, text: string, files: string[]): void {
    const kept = this.end.emit(HUB_MAIL_EVENT, { task, sessionId, text, files }).catch((error: unknown) => {
      this.log(`machine: the words for the session ${sessionId} of ${task} did not go to the hub: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    })
    this.sent.set(sessionId, kept)
  }

  /** `MachineEnd.hook`, with a mail request behind the words of its session. */
  async hook(request: HookRequest): Promise<HookAnswer | undefined> {
    const session = mailRouteOf(request.path)
    if (session !== undefined) await this.taken(decodeURIComponent(session))
    return this.end.hook(request)
  }

  /** Off the link it does not wait and the words stay marked: the first request once it is back goes behind them too. */
  private async taken(sessionId: string): Promise<void> {
    const kept = this.sent.get(sessionId)
    if (kept === undefined) return
    const seq = await kept
    if (seq !== undefined) {
      await this.end.flushed()
      const [oldest] = await this.store.eventsAfter(seq - 1, 1)
      if (oldest?.seq === seq) return
    }
    if (this.sent.get(sessionId) === kept) this.sent.delete(sessionId)
  }
}
