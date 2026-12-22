import type { PeerNote } from '../../../src/sessions/feed.js'
import { t } from '../i18n/index.js'
import { PeerDoneIcon, PeerInIcon, PeerOutIcon } from '../ui/icons.js'
import './peerLine.css'

/** As much of a message as one line may show: the stylesheet cuts the rest. */
const START_CHARS = 300

const ICONS = { from: PeerInIcon, to: PeerOutIcon, idle: PeerDoneIcon }

/** The start of a message as plain words in one line: a fence, a heading's marks, bold and code signs left out. */
function startOf(message: string): string {
  return message
    .slice(0, START_CHARS)
    .replace(/^[ \t]*(?:```.*$|#{1,6}[ \t]+)/gm, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A line about another session in one row (BTN-2216): who it is, then the start of the message, cut at the row's end.
 * `text` — the line's own, the message of one that came; `bare` — without the start, as over an opened message.
 */
export function PeerHead({ peer, text, bare = false }: { peer: PeerNote; text: string; bare?: boolean }) {
  const Icon = ICONS[peer.way]
  const start = startOf(peer.message ?? text)
  return (
    <span className={`peer__head${peer.way === 'idle' ? ' peer__head--idle' : ''}`}>
      <Icon />
      <span className="peer__who">{t.session.chat.peer[peer.way](peer.name)}</span>
      {!bare && peer.way !== 'idle' && start !== '' && <span className="peer__start">{start}</span>}
    </span>
  )
}
