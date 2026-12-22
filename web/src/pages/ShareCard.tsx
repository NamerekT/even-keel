import { useEffect, useId, useState } from 'react'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import type { Share } from '../../../src/sessions/share.js'
import { t } from '../i18n/index.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { Tipped } from '../ui/Tipped.js'
import { fileName } from './feedLine.js'
import type { Media } from './MediaViewer.js'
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
}

/** The files a session sent the user (`SendUserFile`): its caption, markdown rendered, pictures and videos as thumbnails, the rest to download. */
export function ShareCard({ tool, share, url, media, onOpen }: Props) {
  return (
    <div className="share">
      <span className="share__caption">{share.caption || t.session.chat.share.title}</span>
      <ul className="share__files">
        {share.files.map((file, index) => {
          const name = fileName(file)
          const kind = sharedKind(file)
          const place = media.byShare.get(`${tool}/${index}`)
          return (
            <li key={`${file}-${index}`} className={kind === 'markdown' ? 'share__doc' : undefined}>
              {kind === 'markdown' ? (
                <SharedMarkdown name={name} url={url(index)} />
              ) : kind === 'image' && place !== undefined ? (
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
 * why, so the page asks for one byte: a gone file is crossed out, one the browser cannot play keeps the link alone.
 */
function SharedVideo({ item, name, url, onOpen }: { item: Media; name: string; url: string; onOpen: () => void }) {
  const [state, setState] = useState<'shown' | 'unplayable' | 'gone'>('shown')
  const ask = () => {
    fetch(url, { headers: { range: 'bytes=0-0' } })
      .then(async (response) => {
        await response.body?.cancel()
        return response.status === 404
      })
      .catch(() => true)
      .then((gone) => setState(gone ? 'gone' : 'unplayable'))
  }
  if (state === 'unplayable') return <Download name={name} url={url} />
  if (state === 'gone') {
    return (
      <span className="thumb-item">
        <GoneTile />
        <TileName name={name} gone />
      </span>
    )
  }
  return <VideoThumb item={item} onOpen={onOpen} onBroken={ask} caption={<TileName name={name} href={url} />} />
}

/** A markdown file read by the page and rendered in place; a long one folds. */
function SharedMarkdown({ name, url }: { name: string; url: string }) {
  const [text, setText] = useState<string | null | undefined>(undefined)
  const bodyId = useId()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    setText(undefined)
    fetch(url)
      .then((response) => (response.ok ? response.text() : null))
      .catch(() => null)
      .then((found) => {
        if (alive) setText(found)
      })
    return () => {
      alive = false
    }
  }, [url])

  if (text === null) return <Gone name={name} />
  const long = text !== undefined && (text.split('\n').length > FOLD_LINES || text.length > FOLD_CHARS)
  return (
    <>
      <Download name={name} url={url} />
      {text === undefined ? (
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
    </>
  )
}

function Download({ name, url }: { name: string; url: string }) {
  return (
    <a className="chat__file share__file" href={url} download={name} aria-label={t.session.chat.share.download(name)}>
      📎 {name}
    </a>
  )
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
