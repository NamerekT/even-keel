import { HOOK_EVENTS, type Mail, type MailEvent } from './mail.js'
import type { MailRelay } from './mailRelay.js'

/**
 * What a machine elsewhere tells of the mail its sessions' hooks asked the hub for (EKR-216): the messages a hook got,
 * by number, and the requests whose answer reached no hook, by the `ask` each one carried.
 */
export interface MailReceipt {
  got: { event: MailEvent; ids: number[] }[]
  lost: string[]
}

/**
 * How long mail handed to another machine waits for its word before it is free again: past the longest pause between
 * the machine's tries to say it (`MailReceipts`), so it runs out only when that machine's service is gone.
 */
const HOLD_MS = 60_000
const MAX_ASK = 64

/** The receipt in the body of a mail request; `undefined` — it has none. */
export function mailReceiptOf(body: Record<string, unknown>): MailReceipt | undefined {
  const got = (Array.isArray(body.got) ? body.got : []).flatMap((each: { event?: unknown; ids?: unknown } | null) =>
    HOOK_EVENTS.includes(each?.event as MailEvent) && Array.isArray(each?.ids)
      ? [{ event: each.event as MailEvent, ids: each.ids.filter((id): id is number => Number.isInteger(id)) }]
      : [],
  )
  const lost = (Array.isArray(body.lost) ? body.lost : []).filter(isAsk)
  return got.length === 0 && lost.length === 0 ? undefined : { got, lost }
}

/** The name a machine elsewhere gave its mail request; `undefined` — a hook of the hub's own machine asks. */
export const mailAskOf = (body: Record<string, unknown>): string | undefined => (isAsk(body.ask) ? body.ask : undefined)

const isAsk = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_ASK

/** The mail on its way to other machines, by request; in memory, as the mailbox's claims are. */
class Handouts {
  private readonly out = new Map<string, { mails: Mail[]; at: number }>()
  /** Requests the machine gave up on, some before the hub got to them: those get no mail. */
  private readonly lost = new Map<string, number>()

  /** `false` — the machine gave up on the request already. */
  open(key: string, mails: Mail[], now: number): boolean {
    if (this.lost.has(key)) return false
    this.out.set(key, { mails, at: now })
    return true
  }

  /** The mail of the request when it is still on its way; it is on its way no more. */
  close(key: string): Mail[] {
    const mails = this.out.get(key)?.mails ?? []
    this.out.delete(key)
    return mails
  }

  lose(key: string, now: number): Mail[] {
    this.lost.set(key, now)
    return this.close(key)
  }

  settled(ids: Set<number>): void {
    for (const [key, { mails }] of this.out) if (mails.every((mail) => ids.has(mail.id))) this.out.delete(key)
  }

  expired(now: number): Mail[] {
    for (const [key, at] of this.lost) if (now - at >= HOLD_MS) this.lost.delete(key)
    return [...this.out].filter(([, { at }]) => now - at >= HOLD_MS).flatMap(([key]) => this.close(key))
  }
}

const byRelay = new WeakMap<MailRelay, Handouts>()

function handoutsOf(relay: MailRelay): Handouts {
  const handouts = byRelay.get(relay) ?? new Handouts()
  byRelay.set(relay, handouts)
  return handouts
}

const keyOf = (sessionId: string, ask: string): string => `${sessionId} ${ask}`

/** The claimed mail goes out on the request `ask`; `false` — that request is over for its machine, the mail is free again. */
export function handOut(relay: MailRelay, sessionId: string, ask: string, mails: Mail[]): boolean {
  if (handoutsOf(relay).open(keyOf(sessionId, ask), mails, relay.now().getTime())) return true
  relay.mailbox.release(mails)
  return false
}

/** The hub's page could not send the answer to the request: its mail waits for the next hook. */
export function takeBack(relay: MailRelay, sessionId: string, ask: string): void {
  relay.mailbox.release(handoutsOf(relay).close(keyOf(sessionId, ask)))
}

/** Frees the mail whose machine said nothing for `HOLD_MS`. */
export function expireHandouts(relay: MailRelay): void {
  const mails = handoutsOf(relay).expired(relay.now().getTime())
  if (mails.length === 0) return
  relay.mailbox.release(mails)
  relay.log(`chain: ${mails[0]!.task}: the machine did not say whether the hook got ${mails.length} message(s) from the page; they wait for the next hook`)
}

export function takeMailReceipt(relay: MailRelay, sessionId: string, receipt: MailReceipt): void {
  for (const { event, ids } of receipt.got) {
    const named = new Set(ids)
    handoutsOf(relay).settled(named)
    const mails = relay.mailbox.settle(relay.mailbox.of(sessionId).filter((mail) => named.has(mail.id)), 'delivered', event)
    if (mails.length === 0) continue
    relay.log(`chain: ${mails[0]!.task}: the hook of the session ${sessionId} on its machine took ${mails.length} message(s) from the page on ${event}`)
    relay.changed()
  }
  for (const ask of receipt.lost) {
    const mails = handoutsOf(relay).lose(keyOf(sessionId, ask), relay.now().getTime())
    if (mails.length === 0) continue
    relay.mailbox.release(mails)
    relay.log(`chain: ${mails[0]!.task}: ${mails.length} message(s) from the page did not reach the hook of the session ${sessionId} on its machine; they wait for the next one`)
  }
}
