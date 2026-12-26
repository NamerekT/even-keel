import type { Mail, MailReason } from '../../../src/sessions/mail.js'
import { promptText } from '../../../src/sessions/promptText.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { Decision } from './askPick.js'
import { withUserMessage } from './chatHandover.js'
import { fileName } from './feedLine.js'

/** A send seen by the window, kept across mailbox and transcript updates. */
export interface SentLine {
  id: number | string
  line: FeedLine
  /** Number of transcript lines already present at a local send. */
  after: number
  midTurn: boolean
  /** It decides a tool call waiting to be approved: the turn goes on, and the transcript gets no line of it (BTN-2131). */
  decision?: Decision
  /** The service took that decision. */
  taken?: boolean
  first?: boolean
  failed?: boolean
  returned?: MailReason
  /**
   * The letters already in the mailbox at the send, so a retry cannot claim the original letter. Their ids, not the
   * highest: a session elsewhere gets letters from the hub's mailbox and its machine's, each numbered on its own (BTN-1983).
   */
  seenMail?: number[]
  mailId?: number
  /**
   * Its letter reached the session (`fate` delivered): the line lands on its transcript line whatever the stamps say,
   * since the hub's `postedAt` and a machine's transcript come from two clocks (EKR-181).
   */
  delivered?: boolean
  queueKey?: string
  hidden?: boolean
  release?: () => void
  /**
   * A failed send the service may have taken all the same: it did not answer (BTN-1847). The send still lands on its
   * transcript line, queue line or letter, and this takes the text it put back out of the field again.
   */
  landing?: () => void
}

/** Whether a send can still find its line: not failed, or failed without an answer from the service. */
export const mayLand = (each: SentLine): boolean => !each.failed || each.landing !== undefined

/** Whether a decision is all there: words beside "Allow" go on to the session as a message of their own, beside "Deny" they are its reason. */
const decided = (each: SentLine): boolean =>
  each.taken === true && (each.decision === 'deny' || (each.line.text === '' && !each.line.files?.length))

export type Delivery = 'delivering' | 'delivered' | 'failed'

export interface FeedMark {
  key: string | null
  delivery: Delivery
  reason?: MailReason
}

export function sameMessage(a: Pick<FeedLine, 'text' | 'files'>, b: Pick<FeedLine, 'text' | 'files'>): boolean {
  const files = b.files ?? []
  return promptText(a.text) === promptText(b.text) && (a.files?.length ?? 0) === files.length &&
    files.every((path, index) => fileName(path) === fileName(a.files![index]!))
}

/** Attach server observations to local sends once. A queue entry can leave a poll before its transcript line arrives. */
export function observeMessages(sent: SentLine[], mail: Mail[], queued: FeedLine[]): SentLine[] {
  const next = [...sent]
  for (const letter of mail) {
    if (letter.fate === 'dismissed') continue
    const line: FeedLine = { kind: 'prompt', at: letter.postedAt, text: letter.text, files: letter.files }
    let index = next.findIndex(each => each.mailId === letter.id)
    if (index < 0) index = next.findIndex(each => each.mailId === undefined && each.seenMail !== undefined &&
      !each.seenMail.includes(letter.id) && mayLand(each) && matchesUpload(each.line, line))
    const entry = next[index] ?? { id: 'mail-' + letter.id, line, midTurn: true, after: 0 }
    const returned = letter.fate === 'returned' ? (letter.reason ?? 'asked') : undefined
    const delivered = letter.fate === 'delivered' ? true : undefined
    if (entry.mailId === letter.id && entry.returned === returned && entry.delivered === delivered) continue
    const updated = { ...entry, mailId: letter.id, line: { ...entry.line, files: letter.files }, returned, delivered, failed: returned !== undefined }
    if (index < 0) next.push(updated)
    else next[index] = updated
  }
  const occurrences = new Map<string, number>()
  for (const line of queued) {
    const signature = JSON.stringify([line.at, line.text, line.files])
    const occurrence = occurrences.get(signature) ?? 0
    occurrences.set(signature, occurrence + 1)
    const queueKey = signature + occurrence
    if (next.some(each => each.queueKey === queueKey)) continue
    const index = next.findIndex(each => each.queueKey === undefined && mayLand(each) && queuedFor(each, line) &&
      sameMessage(each.line, line))
    if (index < 0) next.push({ id: 'queue-' + queueKey, after: 0, midTurn: true, line, queueKey })
    else next[index] = { ...next[index]!, queueKey }
  }
  return next.length === sent.length && next.every((each, i) => each === sent[i]) ? sent : next
}

const QUEUE_SKEW_MS = 5 * 60_000

/**
 * Whether the CLI's queue line can be this send. A send the page took for one to an idle session can still be queued:
 * its view of the turn lags the server's. A local send is stamped by the browser's clock and the queue line by the
 * agent machine's, so neither one's order nor their distance is exact (BTN-1846).
 */
function queuedFor(send: SentLine, line: FeedLine): boolean {
  const gap = Date.parse(line.at) - Date.parse(send.line.at)
  return typeof send.id === 'number' ? Math.abs(gap) <= QUEUE_SKEW_MS : send.midTurn && gap >= 0
}

/** The inbox can rename colliding files or unpack a zip into a folder. */
export function matchesUpload(local: Pick<FeedLine, 'text' | 'files'>, saved: Pick<FeedLine, 'text' | 'files'>): boolean {
  if (sameMessage(local, saved)) return true
  return promptText(local.text) === promptText(saved.text) && !!local.files?.length && local.files.length === saved.files?.length &&
    saved.files.every((path, i) => {
      const name = fileName(path).replace(/ \(\d+\)(?=\.[^.]+$|$)/, '')
      const original = fileName(local.files![i]!)
      return name === original || original.toLowerCase().endsWith('.zip') && name === original.slice(0, -4)
    })
}

/**
 * `shift` — from a send's `after`, a number of the whole transcript's lines, to the index in `lines`: those of the part
 * not loaded are only the ones kept of it (BTN-1920).
 */
export function sentFeed(lines: FeedLine[], sent: SentLine[], shift = 0) {
  const marks = new Map<FeedLine, FeedMark>()
  const shown = withUserMessage(lines)
  for (const line of shown) if (isReply(line)) marks.set(line, { key: null, delivery: 'delivered' })
  const afterOf = (each: SentLine) => (each.after > 0 ? Math.max(0, each.after + shift) + shown.length - lines.length : each.after)
  let unread: SentLine[] = []
  for (const each of sent) {
    if (each.hidden) continue
    const after = afterOf(each)
    const landed = mayLand(each) && shown.find((line, index) => index >= after && marks.get(line)?.key === null &&
      (typeof each.id === 'number' || each.delivered === true || line.at >= each.line.at) &&
      (each.first ? (shown === lines || index === shown.findIndex(isReply) + 1) :
        matchesUpload(each.line, line) || (each.line.answers?.ask !== undefined && each.line.answers.ask === line.answers?.ask)))
    if (landed) marks.set(landed, { key: 'sent-' + each.id, delivery: 'delivered' })
    else unread.push(each)
  }
  const expanded = landedTogether(shown, unread, marks, afterOf)
  unread = unread.filter(each => !expanded.taken.has(each))
  const pending = new Map<number, FeedLine[]>()
  for (const each of unread) {
    const line = each.failed ? { ...each.line, answers: undefined } : each.line
    if (each.failed && !line.text && !line.files?.length) continue
    marks.set(line, { key: 'sent-' + each.id, delivery: each.failed ? 'failed' : decided(each) ? 'delivered' : 'delivering', ...(each.returned && { reason: each.returned }) })
    const later = shown.findIndex((other, index) => index >= afterOf(each) && other.at > line.at)
    const place = later < 0 ? shown.length : later
    const bucket = pending.get(place) ?? []
    bucket.push(line)
    pending.set(place, bucket)
  }
  const all = pending.size || expanded.lines.size
    ? shown.flatMap((line, i) => [...(pending.get(i) ?? []), ...(expanded.lines.get(line) ?? [line])]).concat(pending.get(shown.length) ?? [])
    : shown
  return { all, unread, marks }
}

/**
 * A resume carries every letter its hooks missed as one prompt, so one transcript line holds several sends. The line
 * gives way to the original bubbles, each delivered under its own key.
 */
function landedTogether(shown: FeedLine[], unread: SentLine[], marks: Map<FeedLine, FeedMark>, afterOf: (each: SentLine) => number) {
  const lines = new Map<FeedLine, FeedLine[]>()
  const taken = new Set<SentLine>()
  const letters = unread.filter(each => each.mailId !== undefined && !each.failed)
  if (letters.length < 2) return { lines, taken }
  shown.forEach((line, index) => {
    if (line.kind !== 'prompt' || marks.get(line)?.key !== null) return
    for (let start = 0; start < letters.length; start++) {
      if (taken.has(letters[start]!) || index < afterOf(letters[start]!) || line.at < letters[start]!.line.at) continue
      for (let end = start + 2; end <= letters.length; end++) {
        const run = letters.slice(start, end)
        if (run.some(each => taken.has(each))) break
        const joined = {
          text: run.map(each => each.line.text.trim()).filter(Boolean).join('\n\n'),
          files: run.flatMap(each => each.line.files ?? []),
        }
        if (!matchesUpload(joined, line)) continue
        for (const each of run) {
          taken.add(each)
          marks.set(each.line, { key: 'sent-' + each.id, delivery: 'delivered' })
        }
        lines.set(line, run.map(each => each.line))
        return
      }
    }
  })
  return { lines, taken }
}

/**
 * The lines a chat window shows for `recorded`, its transcript as read: `undefined` while the first read is out, which
 * keeps the loader over mail letters and a reopened chat's first message (BTN-1698). Sends show without a read only while
 * there is no session to read, or when this window sent them: only its own sends carry `seenMail`. `cut` — `recorded`
 * starts after a part of the transcript not loaded (BTN-1920), which had the first prompt.
 */
export function shownLines(session: string | null, recorded: FeedLine[] | null | undefined, sent: SentLine[], cut = false) {
  if (recorded === undefined && session !== null && !sent.some(each => each.seenMail !== undefined)) {
    return { lines: undefined, awaitingFirstPrompt: false, starting: false }
  }
  const awaitingFirstPrompt = sent[0]?.first === true && sent[0].failed !== true && !cut && !recorded?.some(isReply)
  const starting = session === null || awaitingFirstPrompt
  const lines = starting || (recorded == null && sent.length > 0) ? (recorded ?? []) : recorded
  return { lines, awaitingFirstPrompt, starting }
}

export function isReply(line: FeedLine): boolean {
  return line.kind === 'answer' || line.kind === 'prompt'
}
