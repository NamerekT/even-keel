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
import type { Media } from './MediaViewer.js'
import { ReadFailure } from './ReadFailure.js'
import { GoneTile, Thumb, TileName, VideoThumb } from './Thumbs.js'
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

/** The files a session sent the user (`SendUserFile`): its caption, markdown rendered, pictures and videos as thumbnails, the rest to download. */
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
                <SharedImage item={media.items[place]!} name={name} onOpen={() => onOpen(place)} />
              ) : kind === 'video' && place !== undefined ? (
                <SharedVideo item={media.items[place]!} name={name} url={url(index)} onOpen={() => onOpen(place)} />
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

function SharedImage({ item, name, onOpen }: { item: Media; name: string; onOpen: () => void }) {
  const [gone, setGone] = useState(false)
  return (
    <span className="thumb-item">
      <Thumb item={item} onOpen={onOpen} onBroken={() => setGone(true)} fallback={<GoneTile />} />
      <TileName name={name} gone={gone} />
    </span>
  )
}

/**
 * A video as its first frame with ▶, its name under it the download link (BTN-2203). A failed `<video>` does not say
 * why, so the page asks for one byte: a gone file is crossed out — only a 404 says so (EKR-237) — any other keeps the
 * link alone.
 */
function SharedVideo({ item, name, url, onOpen }: { item: Media; name: string; url: string; onOpen: () => void }) {
  const [state, setState] = useState<'shown' | 'unplayable' | 'gone'>('shown')
  const ask = () => {
    fetch(url, { headers: { range: 'bytes=0-0' } })
      .then(async (response) => {
        await response.body?.cancel()
        return response.status === 404
      })
      .catch(() => false)
      .then((gone) => setState(gone ? 'gone' : 'unplayable'))
  }
  const { press, already } = useDownload(name, url)
  if (state === 'unplayable') return <Download name={name} url={url} />
  if (state === 'gone') {
    return (
      <span className="thumb-item">
        <GoneTile />
        <TileName name={name} gone />
      </span>
    )
  }
  const caption = (
    <span className="share__download">
      <TileName name={name} href={url} onClick={press} />
      {already}
    </span>
  )
  return <VideoThumb item={item} onOpen={onOpen} onBroken={ask} caption={caption} />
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

/** The press of a link to a file: one while the file is under way starts no second download (`downloads.ts`) and `already` says so. */
function useDownload(name: string, url: string) {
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

  const already = (
    <span className="share__held" role="status">
      {held > 0 && t.session.chat.share.already}
    </span>
  )
  return { press, already }
}

/** A link to a file, downloaded by the browser itself. */
export function Download({ name, url }: { name: string; url: string }) {
  const { press, already } = useDownload(name, url)
  return (
    <span className="share__download">
      <a className="chat__file share__file" href={url} download={name} aria-label={t.session.chat.share.download(name)} onClick={press}>
        📎 {name}
      </a>
      {already}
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
