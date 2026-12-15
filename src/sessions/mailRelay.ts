import type { Language } from '../language.js'
import type { UnansweredMail } from '../state.js'
import { mailIn, mailMessage, mailPrompt, type Mail, type MailEvent, type NoteOf } from './mail.js'
import { mailOutcome, type Mailbox } from './mailbox.js'
import { expireHandouts, handOut, takeBack } from './mailHandouts.js'
import { stoppedCall } from './stopped-note.js'

/** What the service gives the mailbox to settle messages and answer the hooks. */
export interface MailRelay {
  /** The task's handoff note, for a `/handoff` among the messages (BTN-964); absent — the shared one. */
  note?: NoteOf
  mailbox: Mailbox
  /**
   * The task's live session: its id, whether it is in the middle of a turn, whether it waits on a question, and whether
   * its turn has ended on its own background command (`shell`, which `midTurn` counts while the command runs).
   */
  live: (task: string) => { sessionId: string; midTurn: boolean; asking: boolean; shell?: boolean } | undefined
  /**
   * Puts the messages into a live session whose turn ended on a background command, with no stop: typed in by its
   * daemon, or else through its inbox (`MachineChat.tell`). `false` — it took nothing; absent — never tried.
   */
  tell?: (task: string, sessionId: string, prompt: string) => Promise<boolean>
  /**
   * The live sessions whose last row is a chat message they got mid-turn and never answered (`SessionView.unansweredMail`:
   * an OpenCode turn that ended right after its plugin posted the message, BTN-1323); absent — none are read.
   */
  unanswered?: () => { task: string; sessionId: string; mail: UnansweredMail }[]
  /** Resolves to whether the queued reply reached the transport; may throw when the session cannot be answered. */
  resume: (task: string, sessionId: string, prompt: string) => Promise<boolean>
  /** The task is over for the chain: its branch is in main or it is done (BTN-558). Never rejects. */
  closed: (task: string) => Promise<boolean>
  language: () => Language
  changed: () => void
  log: (line: string) => void
  now: () => Date
}

/**
 * The race of a message and the end of a turn: what still waits for a session that is no longer in a turn goes to it by
 * a resume, or back to the chat when the session asked a question meanwhile or is gone (BTN-181).
 */
export async function settleMail(relay: MailRelay): Promise<void> {
  expireHandouts(relay)
  const deliveries: Promise<void>[] = []
  const bySession = new Map<string, Mail[]>()
  for (const mail of relay.mailbox.waiting()) bySession.set(mail.sessionId, [...(bySession.get(mail.sessionId) ?? []), mail])
  for (const [sessionId, mails] of bySession) {
    const task = mails[0]!.task
    const live = relay.live(task)
    const own = live?.sessionId === sessionId ? live : undefined
    if (own?.shell === true && !own.asking && relay.tell !== undefined && mails.some((mail) => !triedOf(relay).has(mail.id))) {
      deliveries.push(told(relay, task, sessionId, mails))
      continue
    }
    const outcome = mailOutcome(mails[0]!.postedAt, own, relay.now())
    if (outcome === 'wait') continue
    // A note on a stopped command is worth no turn of its own, and there is nobody to give it back to (BTN-2129).
    relay.mailbox.settle(mails.filter((mail) => stoppedCall(mail.text) !== null), 'dismissed')
    const words = mails.filter((mail) => stoppedCall(mail.text) === null)
    if (words.length === 0) continue
    if (outcome === 'resume') {
      deliveries.push(resumed(relay, task, sessionId, words))
      continue
    }
    relay.mailbox.settle(words, 'returned', null, own === undefined ? 'gone' : 'asked')
    relay.log(`chain: ${task}: ${words.length} message(s) from the page went back to the chat: the session ${sessionId} ${own === undefined ? 'is gone' : 'asked a question'} before its hooks took them`)
    relay.changed()
  }
  for (const each of relay.unanswered?.() ?? []) deliveries.push(answerPosted(relay, each.task, each.sessionId, each.mail))
  await Promise.all(deliveries)
}

/** The posted lines a resume already repeated, by relay: `<session> <row id>`. Each is tried once a service run. */
const repeated = new WeakMap<MailRelay, Set<string>>()

/**
 * A message the hook took and the session got as its last line, unanswered when the turn ended: the session goes on by a
 * resume with the same text, once its turn is over and 10 s after the line. The session's transcript then holds the
 * line twice; the feed shows the message once. Only a message this mailbox gave the session counts.
 */
async function answerPosted(relay: MailRelay, task: string, sessionId: string, mail: UnansweredMail): Promise<void> {
  const tried = repeated.get(relay) ?? new Set<string>()
  repeated.set(relay, tried)
  const key = `${sessionId} ${mail.id}`
  if (tried.has(key)) return
  const live = relay.live(task)
  if (mailOutcome(mail.at, live?.sessionId === sessionId ? live : undefined, relay.now()) !== 'resume') return
  const given = new Set(relay.mailbox.delivered(sessionId).map((each) => each.id))
  if (!mailIn(mail.text).some(({ id }) => given.has(id))) return
  tried.add(key)
  if (await relay.closed(task)) return
  let delivered = false
  try {
    delivered = await relay.resume(task, sessionId, mail.text)
  } catch (error) {
    relay.log(`chain: ${task}: the session ${sessionId} ended its turn before answering the page's message it got, and cannot be resumed: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  relay.log(delivered
    ? `chain: ${task}: the session ${sessionId} ended its turn before answering the page's message it got; it went on by a resume`
    : `chain: ${task}: the session ${sessionId} ended its turn before answering the page's message it got, and the resume did not deliver it`)
}

/** The messages each relay tried to tell a session once (`told`): one it did not take waits for the hooks or the resume. */
const toldOnce = new WeakMap<MailRelay, Set<number>>()

function triedOf(relay: MailRelay): Set<number> {
  const tried = toldOnce.get(relay) ?? new Set<number>()
  toldOnce.set(relay, tried)
  return tried
}

/**
 * The race of a message and a turn that ends on a background command (BTN-1942): the session counts as mid-turn until
 * the command ends, but its hooks ask no more before its next turn, so what waits goes to it at once, the way a later
 * message would — never by a stop, which would end the command too. No grace: a hook that takes the messages first
 * leaves nothing to claim.
 */
async function told(relay: MailRelay, task: string, sessionId: string, waiting: Mail[]): Promise<void> {
  const mails = relay.mailbox.claim(waiting)
  if (mails.length === 0) return
  if (await closedFor(relay, task, sessionId, mails)) return
  for (const mail of mails) triedOf(relay).add(mail.id)
  const prompt = mails.map((mail) => mailPrompt(mail, relay.language(), relay.note)).join('\n')
  let delivered = false
  let failure = ''
  try {
    delivered = await relay.tell!(task, sessionId, prompt)
  } catch (error) {
    failure = `: ${error instanceof Error ? error.message : String(error)}`
  }
  if (!delivered) {
    relay.mailbox.release(mails)
    relay.log(`chain: ${task}: the session ${sessionId} waits on its background command and did not take ${mails.length} message(s) from the page${failure}; they wait for its hooks`)
    return
  }
  relay.mailbox.settle(mails, 'delivered', 'resume')
  relay.log(`chain: ${task}: the session ${sessionId} waits on its background command, past its hooks; ${mails.length} message(s) from the page went into it`)
  relay.changed()
}

async function resumed(relay: MailRelay, task: string, sessionId: string, waiting: Mail[]): Promise<void> {
  const mails = relay.mailbox.claim(waiting)
  if (mails.length === 0) return
  if (await closedFor(relay, task, sessionId, mails)) return
  const prompt = mails.map((mail) => mailPrompt(mail, relay.language(), relay.note)).join('\n')
  let delivered = false
  try {
    delivered = await relay.resume(task, sessionId, prompt)
  } catch (error) {
    relay.log(`chain: ${task}: the session ${sessionId} ended its turn before its hooks took the page's message and cannot be resumed: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (delivered) relay.mailbox.settle(mails, 'delivered', 'resume')
  else relay.mailbox.settle(mails, 'returned', null, (await relay.closed(task)) ? 'closed' : 'gone')
  relay.log(delivered
    ? `chain: ${task}: the session ${sessionId} ended its turn before its hooks took ${mails.length} message(s) from the page; they went by a resume`
    : `chain: ${task}: ${mails.length} message(s) from the page went back to the chat: the resume of the session ${sessionId} did not deliver them`)
  relay.changed()
}

export interface HookMail {
  message: string
  /** The numbers of the messages in it. */
  ids: number[]
  /** Called once the HTTP response finishes, or fails before it finishes. */
  finish: (delivered: boolean) => void
}

/**
 * The claimed messages of a task that is over for the chain go back to the chat, not to its session: the work they
 * ask for would land in the worktree of a closed task, which no merge closes again (BTN-558).
 */
async function closedFor(relay: MailRelay, task: string, sessionId: string, mails: Mail[]): Promise<boolean> {
  if (!(await relay.closed(task))) return false
  relay.mailbox.settle(mails, 'returned', null, 'closed')
  relay.log(`chain: ${task}: ${mails.length} message(s) from the page went back to the chat: the task is over for the chain, so the session ${sessionId} does not get them`)
  relay.changed()
  return true
}

/**
 * Reserves the hook's text until the HTTP response is sent; `null` when nothing waits, or the task is over. `ask` —
 * the request of a session on another machine: its mail stays reserved until that machine says whether the hook got it
 * (`takeMailReceipt`, EKR-216), since the response ends at the hub's side of the link.
 */
export async function mailFor(relay: MailRelay, sessionId: string, event: MailEvent, ask?: string): Promise<HookMail | null> {
  expireHandouts(relay)
  const taken = relay.mailbox.take(sessionId)
  if (taken.length === 0) return null
  if (await closedFor(relay, taken[0]!.task, sessionId, taken)) return null
  if (ask !== undefined && !handOut(relay, sessionId, ask, taken)) return null
  let finished = false
  return {
    message: mailMessage(taken, event, relay.language(), relay.note),
    ids: taken.map((mail) => mail.id),
    finish: (delivered) => {
      if (finished) return
      finished = true
      if (ask !== undefined) {
        if (!delivered) takeBack(relay, sessionId, ask)
      } else if (delivered) {
        relay.mailbox.settle(taken, 'delivered', event)
        relay.log(`chain: ${taken[0]!.task}: the hook of the session ${sessionId} took ${taken.length} message(s) from the page on ${event}`)
        relay.changed()
      } else {
        relay.mailbox.release(taken)
      }
    },
  }
}
