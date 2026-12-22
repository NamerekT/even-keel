import type { FeedLine, PeerNote } from './feed.js'
import type { EntryOrigin } from './entry.js'

/** Claude's tool for a message to a subagent or to another session. */
const SEND_TOOL = 'SendMessage'
/** An address of another session's channel, `uds:/run/…`; a name or a subagent's id has no scheme. */
const ADDRESS = /^[a-z][a-z-]*:\S/i

const TAGGED = /<(cross-session|peer)-message\b([^>]*)>\n?([\s\S]*?)\n?<\/\1-message>/
const FROM_NAME = /\bfrom-name="([^"]+)"/
const LEAD = /^\s*(?:Another Claude|A peer) session sent a message(?: while you were working)?:\s*/
const TAIL = /\n\s*This (?:came|is) from another Claude session\b[\s\S]*$/
/** A subagent's report comes as a peer's too: it is not another session's. */
const SUBAGENT = /^\s*(?:<agent-message\b|\[Subagent hand-back\])/

const IDLE_HEAD = '[Cross-session idle notice]'
const IDLE_NOW = /^"([^"]*)", which you asked to be notified about, is idle now\b/

/** What a peer's record holds: its words without the CLI's frame, who sent them and from which address. */
interface PeerMessage {
  text: string
  name?: string
  address?: string
}

const said = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** The message of another session in a record of origin `peer`; `null` — none in it, or a subagent's. */
export function peerMessage(origin: EntryOrigin | undefined, content: string): PeerMessage | null {
  if (origin?.kind !== 'peer') return null
  const bare = content.replace(LEAD, '')
  if (SUBAGENT.test(bare)) return null
  const tagged = TAGGED.exec(content)
  const text = said(origin.body) ?? said(tagged?.[3] ?? bare.replace(TAIL, ''))
  if (text === undefined) return null
  const name = said(origin.name) ?? said(FROM_NAME.exec(tagged?.[2] ?? '')?.[1])
  const address = said(origin.from)
  return { text, ...(name !== undefined && { name }), ...(address !== undefined && { address }) }
}

/** Whether `content` is the CLI's own notice about another session's turn; `who` — the one it says is idle now. */
export function idleNotice(content: string): { who?: string } | null {
  const text = content.trimStart()
  if (!text.startsWith(IDLE_HEAD)) return null
  const who = IDLE_NOW.exec(text.slice(IDLE_HEAD.length).trimStart())?.[1]
  return who === undefined ? {} : { who }
}

/** A call that sends another session a message; `null` — any other call, one to the session's own subagent too. */
export function sentToSession(tool: string, input: Record<string, unknown>): { to: string; message: string } | null {
  if (tool !== SEND_TOOL || typeof input.to !== 'string' || typeof input.message !== 'string') return null
  if (input.recipient_kind !== 'session' && !input.to.startsWith('uds:')) return null
  return { to: input.to, message: input.message }
}

/**
 * The names of the sessions a transcript hears from, by address: only a message that came from an address names it. A
 * line about an address nobody has named yet gets the name when a later message brings it.
 */
export class PeerNames {
  private readonly names = new Map<string, string>()
  private readonly unnamed = new Map<string, PeerNote[]>()

  learn({ address, name }: PeerMessage): void {
    if (address === undefined || name === undefined || !ADDRESS.test(address)) return
    this.names.set(address, name)
    for (const peer of this.unnamed.get(address) ?? []) peer.name = name
    this.unnamed.delete(address)
  }

  /** The note of a line about `who`, an address or a plain name. */
  note(way: PeerNote['way'], who: string, message?: string): PeerNote {
    const name = this.names.get(who) ?? (ADDRESS.test(who) ? undefined : said(who))
    const peer: PeerNote = { way, ...(name !== undefined && { name }), ...(message !== undefined && { message }) }
    if (name === undefined) this.unnamed.set(who, [...(this.unnamed.get(who) ?? []), peer])
    return peer
  }
}

/** The feed line of a message another session sent. */
export function peerLine(at: string, text: string, name: string | undefined): FeedLine {
  return { at, kind: 'peer', text, peer: { way: 'from', ...(name !== undefined && { name }) } }
}
