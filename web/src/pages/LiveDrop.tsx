import { useState, type RefObject } from 'react'
import type { DropAt } from '../../../src/browser/live.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import type { TabWatch } from '../live/tab.js'
import { Band } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { CloseIcon } from '../ui/icons.js'

export interface LiveDropState {
  onDrop: (files: File[], at: DropAt) => void
  /** The files still on their way to the tab's machine. */
  sending: number
  failed: Notice | null
  dismiss: () => void
}

/** The files a person drops on a live tab, taken to its page (BTN-2814, `docs/browser/files.md`). */
export function useLiveDrop(watch: RefObject<TabWatch | null>): LiveDropState {
  const [sending, setSending] = useState(0)
  const [failed, setFailed] = useState<Notice | null>(null)
  const onDrop = (files: File[], at: DropAt) => {
    const to = watch.current
    if (to?.drop === undefined) return
    setFailed(null)
    setSending((now) => now + files.length)
    // The page goes on feeling the files until they reach it: only a failure takes them away.
    to.drop(files, at)
      .catch((error: unknown) => {
        setFailed(noticeOf(error))
        to.input({ kind: 'drag', type: 'leave' })
      })
      .finally(() => setSending((now) => now - files.length))
  }
  return { onDrop, sending, failed, dismiss: () => setFailed(null) }
}

export function DropBands({ drop }: { drop: LiveDropState }) {
  return (
    <>
      <FoldPresence>
        {drop.sending > 0 && (
          <Band tone="note" className="live-tab__sending">
            <span role="status">{t.session.chat.live.dropping(drop.sending)}</span>
          </Band>
        )}
      </FoldPresence>
      <FoldPresence>
        {drop.failed !== null && (
          <Band
            tone="error"
            className="live-tab__failed"
            action={
              <button type="button" className="icon-button" aria-label={t.common.close} onClick={drop.dismiss}>
                <CloseIcon />
              </button>
            }
          >
            <span role="alert">{say(drop.failed)}</span>
          </Band>
        )}
      </FoldPresence>
    </>
  )
}
