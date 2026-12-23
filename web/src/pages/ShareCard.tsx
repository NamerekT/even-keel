import { useState } from 'react'
import type { Share } from '../../../src/sessions/share.js'
import { t } from '../i18n/index.js'
import { useChatFiles } from './feedFiles.js'
import { ChatFileTile } from './ChatFileTile.js'
import { Download, useDownload } from './Download.js'
import { fileName } from './feedLine.js'
import type { Media } from './MediaViewer.js'
import { GoneFile, GoneTile, Thumb, TileName, VideoThumb } from './Thumbs.js'
import { sentKind, type TranscriptMedia } from './transcriptMedia.js'
import './share.css'

interface Props {
  tool: string
  share: Share
  url: (index: number) => string
  media: TranscriptMedia
  onOpen: (place: number) => void
}

export const shareKey = (tool: string, index: number): string => `${tool}/${index}`

/** The files a session sent the user (`SendUserFile`): its caption, pictures and videos as thumbnails, the rest as file tiles. */
export function ShareCard({ tool, share, url, media, onOpen }: Props) {
  const files = useChatFiles()
  return (
    <div className="share">
      <span className="share__caption">{share.caption || t.session.chat.share.title}</span>
      <ul className="share__files">
        {share.files.map((file, index) => {
          const name = fileName(file)
          const kind = sentKind(file)
          const place = media.byShare.get(shareKey(tool, index))
          return (
            <li key={`${file}-${index}`}>
              {kind === 'image' && place !== undefined ? (
                <SharedImage item={media.items[place]!} name={name} onOpen={() => onOpen(place)} />
              ) : kind === 'video' && place !== undefined ? (
                <SharedVideo item={media.items[place]!} name={name} url={url(index)} onOpen={() => onOpen(place)} />
              ) : files !== null ? (
                <ChatFileTile file={files.shared(share, tool, index)} />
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
 * why, so the page asks for one byte: a gone file is crossed out — only a 404 says so (EKR-237) — any other is a file
 * tile to download.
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
  if (state === 'gone') return <GoneFile name={name} />
  const caption = (
    <span className="share__download">
      <TileName name={name} href={url} onClick={press} />
      {already}
    </span>
  )
  return <VideoThumb item={item} onOpen={onOpen} onBroken={ask} caption={caption} />
}
