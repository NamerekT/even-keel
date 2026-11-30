import type { LaunchEntry } from '../chain/dispatcher.js'
import { saveKeySpend, type KeySpendGrowth } from '../account/spend.js'
import { appendLaunch } from '../chain/store.js'
import type { MachineEvent } from '../link/protocol.js'
import { saveMailboxChange, type MailboxChange } from '../sessions/mailbox-store.js'
import { saveWarmPing, type WarmPing } from '../sessions/warm-pings.js'
import { saveSessionWindows } from '../storage/context-windows.js'
import { inTransaction, type Db } from '../storage/database.js'

export const LAUNCH_EVENT = 'launch.record'
export const WINDOWS_EVENT = 'session.windows'
export const MAILBOX_EVENT = 'chat.mailbox'
export const SPEND_EVENT = 'key.spend'
export const WARM_EVENT = 'warm.ping'

export function isRecordEvent(type: string): boolean {
  return type === LAUNCH_EVENT || type === WINDOWS_EVENT || type === MAILBOX_EVENT || type === SPEND_EVENT || type === WARM_EVENT
}

/**
 * The machine's durable records go to its outbox; only the hub owns their tables. The machine keeps its own launch
 * journal in memory: what the hub handed it at the start (`restore`) and every launch since.
 */
export class MachineRecords {
  constructor(
    private readonly emit: (type: string, payload: unknown) => Promise<unknown>,
    readonly journal: LaunchEntry[] = [],
  ) {}

  /**
   * A move the hub did not live to see end is recovered from the state it kept mid-move (BTN-1943): the entry the move
   * wrote, of the same session, reason and start, is in the journal already and goes neither in again nor to the hub.
   */
  async launch(entry: LaunchEntry): Promise<void> {
    if (this.journal.some((kept) => sameLaunch(kept, entry) && kept.task === entry.task && kept.reason === entry.reason)) return
    this.journal.push(entry)
    await this.emit(LAUNCH_EVENT, entry)
  }

  /** The journal the hub keeps, before the machine's own launches since: those are already in it once taken. */
  restore(entries: LaunchEntry[]): void {
    const own = this.journal.filter((entry) => !entries.some((kept) => sameLaunch(kept, entry)))
    this.journal.splice(0, this.journal.length, ...entries, ...own)
  }

  /** A launch the hub's chain made on this machine (BTN-1803): the hub keeps it already, so it is not sent back. */
  launched(entry: LaunchEntry): void {
    if (!this.journal.some((kept) => sameLaunch(kept, entry))) this.journal.push(entry)
  }

  async windows(windows: [string, number][], at: number): Promise<void> {
    await this.emit(WINDOWS_EVENT, { windows, at })
  }

  async mailbox(change: MailboxChange): Promise<void> {
    await this.emit(MAILBOX_EVENT, change)
  }

  async spend(growth: KeySpendGrowth): Promise<void> {
    await this.emit(SPEND_EVENT, growth)
  }
}

const sameLaunch = (a: LaunchEntry, b: LaunchEntry): boolean => a.sessionId === b.sessionId && a.at === b.at

/** How far back a machine elsewhere's journal reaches when the hub hands it back: tasks quiet longer have no live session. */
export const MACHINE_JOURNAL_DAYS = 14

/**
 * The hub's journal entries of a machine elsewhere, handed back at its connection (BTN-1803): every entry of each task
 * it ran with one since `since` or that it holds now, so the command does not grow with the archive.
 */
export function machineJournal(entries: readonly LaunchEntry[], machine: string, since: Date, holds: (project: string, task: string) => boolean): LaunchEntry[] {
  const own = entries.filter((entry) => entry.machine === machine)
  const from = since.toISOString()
  const kept = new Set(own.filter((entry) => entry.at >= from || holds(entry.project, entry.task)).map((entry) => `${entry.project}\0${entry.task}`))
  return own.filter((entry) => kept.has(`${entry.project}\0${entry.task}`))
}

/**
 * A record and the link's receipt commit together. A crash after this transaction but before the HTTP answer (or
 * HubEnd's redundant eventTaken) cannot append the journal twice. No write-behind belongs inside this handler.
 */
export function saveMachineRecord(db: Db, machine: string, event: MachineEvent): Promise<boolean> {
  return inTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ last_event: string }>('select last_event from machines where id = $1 for update', [machine])
    if (rows[0] === undefined) throw new Error(`machine: no machine ${machine}`)
    if (Number(rows[0].last_event) >= event.seq) return false
    if (event.type === LAUNCH_EVENT) await appendLaunch(tx, event.payload as LaunchEntry)
    else if (event.type === WINDOWS_EVENT) {
      const { windows, at } = event.payload as { windows: [string, number][]; at: number }
      await saveSessionWindows(tx, windows, at)
    } else if (event.type === MAILBOX_EVENT) await saveMailboxChange(tx, event.payload as MailboxChange, machine)
    else if (event.type === SPEND_EVENT) await saveKeySpend(tx, event.payload as KeySpendGrowth)
    else if (event.type === WARM_EVENT) await saveWarmPing(tx, machine, event.payload as WarmPing)
    else throw new Error(`machine: unknown record ${event.type}`)
    await tx.query('update machines set last_event = $2 where id = $1', [machine, event.seq])
    return true
  })
}
