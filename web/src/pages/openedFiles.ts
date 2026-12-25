/**
 * The files a person opened in the side panel from their own device (BTN-2382). The page holds each one itself, so its tab
 * shows it before it is sent and keeps showing it after; a reload loses them, and a tab not sent by then goes with its file.
 */
import type { ChatTab } from './chatTabs.js'
import { fileKind } from './feedFiles.js'
import { newBlockId } from './replyBlocks.js'
import { chosenName, sentKind } from './transcriptMedia.js'

const PREFIX = 'local/'

interface Opened {
  file: File
  /** An object URL of a picture or a video, revoked with the tab. */
  url: string | null
  sending: 'no' | 'sent' | 'settled'
  /** How many files of this name the feed of `session` had before the first send: the one sent is past them. */
  before?: { session: string; count: number }
  tried: boolean
}

const opened = new Map<string, Opened>()

/** Whether the `ref` of a tab is of such a file. */
export const isOpened = (ref: string): boolean => ref.startsWith(PREFIX)

/** The tab of a file from the person's device; `null` — the page cannot show it. */
export function openedTab(file: File): ChatTab | null {
  const media = sentKind(file.name)
  if (media === null && fileKind(file.name) === 'other') return null
  const ref = `${PREFIX}${newBlockId()}/${encodeURIComponent(file.name)}`
  opened.set(ref, { file, url: media === null ? null : URL.createObjectURL(file), sending: 'no', tried: false })
  const title = file.name
  return media === null ? { kind: 'file', ref, title } : { kind: 'media', ref, title, media: [{ kind: media, name: title, ref, from: ref }] }
}

/** The file of a tab; `null` — not such a tab, or the page was loaded anew since. */
export const openedFile = (ref: string): File | null => opened.get(ref)?.file ?? null
export const openedUrl = (ref: string): string | null => opened.get(ref)?.url ?? null

/** Whether the tab has something to show: its file, or what the chat has of it once it was sent. */
export const canReopen = ({ ref, kind, file, media }: ChatTab): boolean =>
  !isOpened(ref) || opened.has(ref) || (kind === 'media' ? media?.some(({ from }) => !isOpened(from)) === true : file !== undefined)

/** Whether the agent has what the tab shows, or gets it with `files`: until a file is sent only the person knows of it. */
export function isAgents({ ref }: ChatTab, files: readonly File[]): boolean {
  const each = opened.get(ref)
  return each === undefined || each.sending !== 'no' || files.includes(each.file)
}

export function forgetOpened(ref: string): void {
  const url = opened.get(ref)?.url
  if (url != null) URL.revokeObjectURL(url)
  opened.delete(ref)
}

/** These files go out with a message, or come back with a refused one. The draft holds the very `File` the tab does. */
export function markSent(files: readonly File[], sent: boolean): void {
  for (const each of opened.values()) {
    if (each.sending === 'settled' || !files.includes(each.file)) continue
    each.sending = sent ? 'sent' : 'no'
    each.tried = true
  }
}

/** A whole path is the transcript's; the message the page itself put into the feed has the bare name. */
export const isWhole = (path: string): boolean => /^(?:[a-z]:)?[\\/]/i.test(path)
const nameOf = (path: string): string => chosenName(path.split(/[\\/]/).pop()!)

/**
 * The name the feed gives a file sent since, out of `named`, every file the person sent in the feed's order; `null` — not
 * sent, not there yet, or told already. A path is its last word: until then the message in the feed is the page's own.
 */
export function sentAs(ref: string, session: string, named: readonly string[]): string | null {
  const each = opened.get(ref)
  if (each === undefined || each.sending === 'settled') return null
  const same = named.filter((file) => nameOf(file) === chosenName(each.file.name))
  if (!each.tried) each.before = { session, count: same.length }
  if (each.sending === 'no') return null
  const found = same.slice(each.before?.session === session ? each.before.count : 0)[0]
  if (found === undefined) return null
  if (isWhole(found)) each.sending = 'settled'
  return found
}
