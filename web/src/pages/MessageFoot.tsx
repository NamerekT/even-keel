import { useEffect, useState } from 'react'
import { formatAgoLong, formatAgoShort, formatFullTime } from '../format.js'
import { t } from '../i18n/index.js'
import { useSharedNow } from '../layout/useNow.js'
import { CheckIcon, CopyIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import './messageFoot.css'

/** How long the check stands in place of the copy icon. */
const COPIED_MS = 1_000

/**
 * The time of a chat message as the time since it, "25 minutes ago", moving on by itself; the exact moment is its tip.
 * `hover` puts it in the left margin, shown only while the line is pointed at, as the calls and the turn's way there show it;
 * the margin is narrow, so there it is short, "25m ago" (BTN-1958).
 */
export function AgoTime({ at, hover = false }: { at: string; hover?: boolean }) {
  const now = useSharedNow()
  if (at === '') return null
  return (
    <Tipped inline align="start" className={`transcript__time${hover ? ' transcript__time--hover' : ''}`} tip={formatFullTime(at)}>
      <time dateTime={at}>{(hover ? formatAgoShort : formatAgoLong)(at, now)}</time>
    </Tipped>
  )
}

/**
 * Copies a message's markdown and shows a check for a second. With no clipboard (plain HTTP from another host) there is
 * no button. `fade` hides it until the message is pointed at, where the pointer hovers.
 */
export function CopyMessage({ text, fade = false }: { text: string; fade?: boolean }) {
  const [copy, setCopy] = useState(0)
  useEffect(() => {
    if (copy === 0) return
    const timer = window.setTimeout(() => setCopy(0), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copy])
  if (text === '' || typeof navigator === 'undefined' || navigator.clipboard === undefined) return null
  const copied = copy !== 0
  const label = copied ? t.common.commandCopied : t.session.chat.message.copy
  return (
    <Tipped inline tip={label} className={`message-foot__copy${fade ? ' message-foot__fade' : ''}${copied ? ' message-foot__copy--done' : ''}`}>
      <button
        type="button"
        className={`icon-button${copied ? ' icon-button--done' : ''}`}
        aria-label={label}
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopy((last) => last + 1), () => undefined)}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </Tipped>
  )
}

/**
 * The foot under the last text of a finished turn (BTN-1954), as the Claude app has it: the copy button, the time since
 * the message and, on the feed's last message while the turn ended without a mark, "Accept as answer". Its room is always
 * held; where the pointer hovers it shows on pointing at the message, on a phone always.
 */
export function MessageFoot({ text, at, onAccept }: { text: string; at: string; onAccept?: () => void }) {
  return (
    <div className="message-foot message-foot__fade">
      <CopyMessage text={text} />
      <AgoTime at={at} />
      {onAccept !== undefined && (
        <Tipped inline tip={`${t.session.acceptWhy} ${t.session.acceptTitle}`} className="message-foot__accept">
          <button type="button" className="button button--small" onClick={onAccept}>
            {t.session.accept}
          </button>
        </Tipped>
      )}
    </div>
  )
}
