import { useId, useState } from 'react'
import type { FeedLine, PeerNote } from '../../../src/sessions/feed.js'
import { t } from '../i18n/index.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { PeerHead } from './PeerHead.js'

/**
 * A message between sessions in the chat (BTN-2216): a quiet row that opens into the whole message, never the user's
 * bubble. The notice that a session ended its turn has nothing to open. `failure` — why a message was not sent.
 */
export function PeerLine({ line, peer, failure }: { line: FeedLine; peer: PeerNote; failure: string | undefined }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (peer.way === 'idle') {
    return (
      <div className="peer peer--idle">
        <PeerHead peer={peer} text="" />
      </div>
    )
  }
  return (
    <div className={`peer${open ? ' peer--open' : ''}`}>
      <FoldToggle className="peer__toggle" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        <PeerHead peer={peer} text={line.text} bare={open} />
        {failure !== undefined && <span className="peer__failed">{t.session.chat.tools.failure}</span>}
      </FoldToggle>
      <FoldBody id={id} open={open}>
        {() => (
          <div className="peer__body">
            <SessionMarkdown text={peer.message ?? line.text} />
            {failure !== undefined && <p className="peer__error">{failure}</p>}
          </div>
        )}
      </FoldBody>
    </div>
  )
}
