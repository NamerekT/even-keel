import { useState, type CSSProperties, type MouseEventHandler, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { fileName } from './feedLine.js'
import { ArchiveFileIcon, FileIcon, FolderIcon, StartIcon, TableFileIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { docKind, shortStem, splitName } from './fileTiles.js'
import { firstFrame, InboxImage, InboxVideo } from './InboxImage.js'
import type { Media } from './MediaViewer.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import './media.css'

interface Props {
  /** Places in `items` of the pictures to show. */
  places: number[]
  items: Media[]
  onOpen: (place: number) => void
}

/** The layers a stack draws at most: the top picture and the edges of two under it. */
const STACK_LAYERS = 3

/** Small pictures in a row that wraps; a click opens the viewer on the picture. */
export function Thumbs({ places, items, onOpen }: Props) {
  if (places.length === 0) return null
  return (
    <span className="thumbs">
      {places.map((place) => (
        <Thumb key={place} item={items[place]!} onOpen={() => onOpen(place)} />
      ))}
    </span>
  )
}

/**
 * The pictures of a folded group as one stack: the first on top, the edges of the next ones under it. A click opens
 * the viewer on the top one, its arrows go on. A picture that will not load leaves the stack; one left is a thumbnail.
 */
export function ThumbStack({ places, items, onOpen }: Props) {
  const [broken, setBroken] = useState<ReadonlySet<number>>(() => new Set())
  const loaded = places.filter((place) => !broken.has(place))
  const top = loaded[0]
  if (top === undefined) return null
  if (loaded.length === 1) return <Thumb item={items[top]!} onOpen={() => onOpen(top)} />
  const layers = loaded.slice(0, STACK_LAYERS)
  return (
    <button
      type="button"
      className="thumb-stack"
      style={{ '--layers': layers.length } as CSSProperties}
      title={items[top]!.name}
      aria-label={t.session.chat.openPictures(items[top]!.name, loaded.length)}
      onClick={() => onOpen(top)}
    >
      {layers.map((place, depth) => (
        <span key={place} className="thumb-stack__layer" style={{ '--depth': depth } as CSSProperties}>
          <img src={items[place]!.url} alt="" decoding="async" onError={() => setBroken((gone) => new Set(gone).add(place))} />
        </span>
      ))}
    </button>
  )
}

/** The characters a name under a tile has room for, its extension included. */
const NAME_CHARS = 15
const STEM_MIN = 5

/** A file's name under its tile: one line cut in its middle, the extension whole; a link to download it with `href`. */
export function TileName({ name, gone = false, href, onClick }: { name: string; gone?: boolean; href?: string; onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  const { stem } = splitName(name)
  const ext = name.slice(stem.length)
  const parts = (
    <>
      <span className="thumb-name__stem">{shortStem(stem, Math.max(STEM_MIN, NAME_CHARS - ext.length))}</span>
      <span className="thumb-name__ext">{ext}</span>
    </>
  )
  const className = gone ? 'thumb-name thumb-name--gone' : 'thumb-name'
  return href === undefined ? (
    <span className={className} title={name}>{parts}</span>
  ) : (
    <a className={className} href={href} download={name} title={name} aria-label={t.session.chat.share.download(name)} onClick={onClick}>{parts}</a>
  )
}

/** The tile of a file the page cannot get: it keeps the preview's size, so the feed does not move. */
export function GoneTile() {
  return (
    <Tipped inline focusable align="start" className="thumb thumb--gone" tip={t.session.chat.share.goneTip}>
      <span aria-hidden="true">⊘</span>
    </Tipped>
  )
}

export function GoneFile({ name }: { name: string }) {
  return (
    <span className="thumb-item">
      <GoneTile />
      <TileName name={name} gone />
    </span>
  )
}

const DOC_ICONS = { archive: ArchiveFileIcon, table: TableFileIcon, document: FileIcon }

interface FileTileProps {
  name: string
  folder?: boolean
  href?: string
  onClick?: MouseEventHandler<HTMLAnchorElement>
  /** Goes under the name. */
  children?: ReactNode
}

/**
 * A file with no preview (BTN-2215): a tile of the preview's size with an icon and the extension, the name under it.
 * With `href` the tile and the name are one link that downloads the file; without it nothing is pressed.
 */
export function FileTile({ name, folder = false, href, onClick, children }: FileTileProps) {
  const ext = folder ? '' : splitName(name).ext
  const Icon = folder ? FolderIcon : DOC_ICONS[docKind(ext)]
  const tile = (
    <>
      <span className="thumb thumb--file" aria-hidden="true">
        <Icon />
        {ext !== '' && <span className="thumb__ext">{ext.toUpperCase()}</span>}
      </span>
      <TileName name={name} />
    </>
  )
  return (
    <span className="thumb-item">
      {href === undefined ? tile : (
        <a className="thumb-link" href={href} download={name} aria-label={t.session.chat.share.download(name)} onClick={onClick}>{tile}</a>
      )}
      {children}
    </span>
  )
}

/** A file as one quiet line, an icon and its name, where a tile is too large. */
export function FileLine({ name }: { name: string }) {
  return (
    <span className="file-line">
      <FileIcon />
      <span className="file-line__name">{name}</span>
    </span>
  )
}

/** What a sent file's tile has on screen, and the class of the element loading its current address. */
function useShown(item: Media) {
  const [seen, setSeen] = useState<{ first: string; last: string } | null>(null)
  const ready = seen?.last === item.url
  const stale = !ready && seen !== null
  // Only what comes onto an empty tile fades in: a next address replacing the picture on screen must not blink.
  const appears = item.inbox === true && (seen === null || seen.first === item.url)
  return {
    ready,
    staleUrl: stale ? seen.last : null,
    className: stale ? 'thumb__next' : appears ? (ready ? 'thumb__appear' : 'thumb__appear thumb__wait') : undefined,
    show: () => setSeen((was) => ({ first: was?.first ?? item.url, last: item.url })),
  }
}

/**
 * A picture the user sent, as a tile that is there from the first frame, empty until the picture loads (BTN-2214). One
 * the browser still holds keeps that address all the way (BTN-1425); without it the address changes — the service's
 * copy, the transcript's once the agent read it — and the picture on screen stays until the next address has loaded, or
 * for good when that one fails (BTN-1390). `unnamed` — a picture Even Keel named itself.
 */
export function InboxThumb({ item, onOpen, unnamed = false }: { item: Media; onOpen: () => void; unnamed?: boolean }) {
  const { staleUrl, className, show } = useShown(item)
  const [broken, setBroken] = useState<string | null>(null)
  const failed = broken === item.url
  const gone = failed && staleUrl === null
  const broke = () => setBroken(item.url)
  return (
    <span className="thumb-item">
      {gone ? (
        <GoneTile />
      ) : (
        <button type="button" className="thumb" title={item.name} aria-label={t.session.chat.openPicture(item.name)} onClick={onOpen}>
          {staleUrl !== null && <img src={staleUrl} alt="" decoding="async" />}
          {!failed && (item.inbox === true
            ? <InboxImage key={item.url} className={className} src={item.url} alt="" loading="lazy" decoding="async" onLoad={show} onGone={broke} />
            : <img key={item.url} className={className} src={item.url} alt="" loading="lazy" decoding="async" onLoad={show} onError={broke} />)}
        </button>
      )}
      {!unnamed && <TileName name={item.name} gone={gone} />}
    </span>
  )
}

/**
 * A video the user sent (BTN-1704): its first frame with ▶, as in the chat field. The agent never reads a video, so past
 * the browser's copy its only address is the service's one of the inbox file, gone once the worktree is cleaned up: then
 * the tile says so, unless a frame is on screen already. Like `InboxThumb`, the frame on screen stays while a next
 * address loads. For a video a session sent (`ShareCard`), `onBroken` tells the caller that no frame came and leaves it
 * to say why; `caption` replaces the name under the tile.
 */
export function VideoThumb({ item, onOpen, onBroken, caption }: { item: Media; onOpen: () => void; onBroken?: () => void; caption?: ReactNode }) {
  const { ready, staleUrl, className, show } = useShown(item)
  const [broken, setBroken] = useState<string | null>(null)
  const failed = broken === item.url && !ready
  const gone = failed && staleUrl === null && onBroken === undefined
  const frame = { muted: true, playsInline: true, preload: 'metadata', 'aria-hidden': true } as const
  const broke = () => {
    setBroken(item.url)
    if (!ready) onBroken?.()
  }
  return (
    <span className="thumb-item">
      {gone ? (
        <GoneTile />
      ) : (
        <button type="button" className="thumb" title={item.name} aria-label={t.session.chat.openPicture(item.name)} onClick={onOpen}>
          {staleUrl !== null && <video {...frame} src={firstFrame(staleUrl)} />}
          {!failed && (item.inbox === true
            ? <InboxVideo key={item.url} {...frame} className={className} src={firstFrame(item.url)} onLoadedMetadata={show} onGone={broke} />
            : <video key={item.url} {...frame} className={className} src={firstFrame(item.url)} onLoadedMetadata={show} onError={broke} />)}
          <span className="chat__play" aria-hidden="true">
            <StartIcon />
          </span>
        </button>
      )}
      {caption ?? <TileName name={item.name} gone={gone} />}
    </span>
  )
}

/**
 * The files of a message the user sent — in the feed or still in the mailbox (BTN-1431): pictures and videos as
 * thumbnails, the rest as file tiles, the name under each. By place alone: the sent line names a file by its name, the
 * transcript's by its path (BTN-1390).
 */
export function SentFiles({ files, media, onOpen }: { files: string[]; media: TranscriptMedia; onOpen: (place: number) => void }) {
  if (files.length === 0) return null
  return (
    <ul className="bubble__files">
      {files.map((file, index) => {
        const place = media.byFile.get(file)
        const item = place === undefined ? undefined : media.items[place]!
        const Shown = item?.kind === 'video' ? VideoThumb : InboxThumb
        return (
          <li key={index}>
            {item === undefined ? <FileTile name={fileName(file)} folder={/[\\/]$/.test(file)} /> : <Shown item={item} onOpen={() => onOpen(place!)} />}
          </li>
        )
      })}
    </ul>
  )
}

export function Thumb({ item, onOpen, fallback = null, onBroken }: { item: Media; onOpen: () => void; fallback?: ReactNode; onBroken?: () => void }) {
  const [broken, setBroken] = useState(false)
  if (broken) return fallback
  const broke = () => {
    setBroken(true)
    onBroken?.()
  }
  return (
    <button type="button" className="thumb" title={item.name} aria-label={t.session.chat.openPicture(item.name)} onClick={onOpen}>
      <img src={item.url} alt="" loading="lazy" decoding="async" onError={broke} />
    </button>
  )
}
