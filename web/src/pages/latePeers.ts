import type { FeedLine, PeerNote } from '../../../src/sessions/feed.js'

/** `lines` with the sessions a later read gave for messages they hold (`Feed.peers`, by call id); the same array when none is new. */
export function withPeers(lines: FeedLine[], peers: Readonly<Record<string, PeerNote>> | undefined): FeedLine[] {
  if (peers === undefined) return lines
  let changed = false
  const next = lines.map((line) => {
    const peer = line.kind === 'tool' && line.tool !== undefined ? peers[line.tool] : undefined
    if (peer === undefined || line.peer !== undefined) return line
    changed = true
    return { ...line, peer }
  })
  return changed ? next : lines
}
