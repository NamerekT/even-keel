import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { Share } from '../../../src/sessions/share.js'
import { t } from '../i18n/index.js'
import { fetchText } from '../live/reads.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { Tipped } from '../ui/Tipped.js'
import { pageDownloads } from './downloads.js'
import { afterLayout, growAtRest } from './feedLayout.js'
import { fileName } from './feedLine.js'
import { ReadFailure } from './ReadFailure.js'
import { Thumb } from './Thumbs.js'
import { sharedKind, type TranscriptMedia } from './transcriptMedia.js'
import './share.css'

/** A shared markdown file longer than this is folded. */
const FOLD_LINES = 24
const FOLD_CHARS = 2000

interface Props {
  tool: string
  share: Share
  url: (index: number) => string
  media: TranscriptMedia
  onOpen: (place: number) => void
  /** The text of a markdown file is in the page and laid out, or the file is gone: `key` is its `shareKey`. */
  onRead?: ((key: string) => void) | undefined
}

export const shareKey = (tool: string, index: number): string => `${tool}/${index}`

/** The files of a share whose text the page reads after the card is drawn. */
export const readKeys = (tool: string, share: Share): string[] =>
  share.files.flatMap((file, index) => (sharedKind(file) === 'markdown' ? [shareKey(tool, index)] : []))

/** The files a session sent the user (`SendUserFile`): its caption, markdown rendered, pictures as thumbnails, the rest to download. */
export function ShareCard({ tool, share, url, media, onOpen, onRead }: Props) {
  return (
    <div className="share">
      <span className="share__caption">{share.caption || t.session.chat.share.title}</span>
      <ul className="share__files">
        {share.files.map((file, index) => {
          const name = fileName(file)
          const kind = sharedKind(file)
          const place = media.byShare.get(shareKey(tool, index))
          if (kind === 'markdown') return <SharedMarkdown key={`${file}-${index}`} name={name} url={url(index)} id={shareKey(tool, index)} onRead={onRead} />
          return (
            <li key={`${file}-${index}`}>
              {kind === 'image' && place !== undefined ? (
                <Thumb item={media.items[place]!} onOpen={() => onOpen(place)} fallback={<Gone name={name} />} />
              ) : (
                <Download name={name} url={url(index)} />
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

interface MarkdownProps {
  name: string
  url: string
  id: string
  onRead: ((key: string) => void) | undefined
}

/** A markdown file read by the page and rendered in place; a long one folds. Only a 404 says that it is gone (EKR-237). */
function SharedMarkdown({ name, url, id, onRead }: MarkdownProps) {
  const ref = useRef<HTMLLIElement>(null)
  const [text, setText] = useState<string | null | undefined>(undefined)
  const [error, setError] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  const bodyId = useId()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const reader = new AbortController()
    setText(undefined)
    setError(null)
    const late = growAtRest(ref.current, reader.signal)
    fetchText(url, reader.signal).then(
      (found) => !reader.signal.aborted && late(() => setText(found)),
      (reason: unknown) => !reader.signal.aborted && late(() => setError(noticeOf(reason))),
    )
    return () => reader.abort()
  }, [url, attempt])

  // A failed read does not count: its Retry brings the text later still.
  const read = text !== undefined
  useEffect(() => (read && onRead !== undefined ? afterLayout(() => onRead(id)) : undefined), [read, id, onRead])

  if (text === null) return <li ref={ref} className="share__doc"><Gone name={name} /></li>
  const long = text !== undefined && (text.split('\n').length > FOLD_LINES || text.length > FOLD_CHARS)
  return (
    <li ref={ref} className="share__doc">
      <Download name={name} url={url} />
      {error !== null ? (
        <ReadFailure error={error} onRetry={() => setAttempt(attempt + 1)} />
      ) : text === undefined ? (
        <span className="placeholder">{t.common.reading}</span>
      ) : long ? (
        <FoldBody id={bodyId} open={open} preview className="share__body">
          <SessionMarkdown text={text} />
        </FoldBody>
      ) : (
        // No fold for a short text: one that mounts open grows from nothing, the height a far entry remembers (BTN-1935).
        <div className="share__body">
          <SessionMarkdown text={text} />
        </div>
      )}
      {long && (
        <FoldToggle className="bubble__more" aria-controls={bodyId} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.session.showLess : t.session.showMore}
        </FoldToggle>
      )}
    </li>
  )
}

/** How long "Already downloading" stays beside the link. */
const HELD_MS = 4_000

/** A link to a file, downloaded by the browser itself; a press while the file is under way starts no second one (`downloads.ts`). */
export function Download({ name, url }: { name: string; url: string }) {
  const [held, setHeld] = useState(0)

  useEffect(() => {
    if (held === 0) return
    const timer = setTimeout(() => setHeld(0), HELD_MS)
    return () => clearTimeout(timer)
  }, [held])

  const press = (event: MouseEvent<HTMLAnchorElement>) => {
    // The fake's files are `data:` addresses.
    if (!url.startsWith('/api/')) return
    const first = pageDownloads.first(url)
    if (first !== null) {
      event.currentTarget.href = first
      return
    }
    event.preventDefault()
    void pageDownloads.again(url).then((next) => {
      if (next === null) setHeld((presses) => presses + 1)
      else startDownload(next, name)
    })
  }

  return (
    <span className="share__download">
      <a className="chat__file share__file" href={url} download={name} aria-label={t.session.chat.share.download(name)} onClick={press}>
        📎 {name}
      </a>
      <span className="share__held" role="status">
        {held > 0 && t.session.chat.share.already}
      </span>
    </span>
  )
}

function startDownload(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
}

/**
 * A file the page cannot get: the worktree that held it is cleaned up, or it lies outside the session's folders.
 * A crossed-out name after ⊘; that it is gone and why is the tip.
 */
export function Gone({ name }: { name: string }) {
  return (
    <Tipped inline focusable align="start" className="chat__file share__gone" tip={t.session.chat.share.goneTip}>
      <span aria-hidden="true">⊘</span>
      <span className="share__gone-name">{name}</span>
    </Tipped>
  )
}
