import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { NextIcon, OpenOutIcon, PrevIcon, ZoomInIcon, ZoomOutIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatMedia, mediaUrl } from './chatMedia.js'
import type { TabMedia } from './chatTabs.js'
import { TabFrame, type TabStatus } from './ChatSidePanel.js'
import { FilmRow, shiftFilm, togglePlay } from './FilmRow.js'
import { HeldPicture, useHeld } from './HeldPicture.js'
import { firstFrame } from './InboxImage.js'
import { LiveMarks } from './LiveMarks.js'
import type { Media } from './MediaViewer.js'
import { openedUrl } from './openedFiles.js'
import { PickButton } from './PickButton.js'
import type { TabViewProps } from './useChatPanel.js'
import { useMediaLoad, type MediaLoad } from './useMediaLoad.js'
import { useMediaPlaces } from './useMediaPlaces.js'
import { usePickKeys } from './usePickKeys.js'
import { usePictureZoom } from './usePictureZoom.js'
import './chatFile.css'
import './liveTab.css'
import './media.css'
import './mediaTab.css'

const FILM_STEP = 5
const NOTHING: TabMedia[] = []

/** Where each group was left, by its tab's `ref`: another tab on view takes this one off the page. */
const places = new Map<string, number>()

/** What the tab holds, by the feed's own names and addresses once it is read; it tells the strip of a changed one. */
function useTabMedia({ tab, onTell }: Pick<TabViewProps, 'tab' | 'onTell'>) {
  const live = useLive()
  const feed = useContext(ChatMedia)
  const kept = tab.media ?? NOTHING
  /** The page holds a picture opened from the person's device itself (BTN-2382), before it is sent and after. */
  const [own] = useState(() => openedUrl(tab.ref))
  const found = kept.map(({ ref }) => feed?.find((each) => each.tab?.ref === ref))
  const now = kept.map((each, index) => {
    const item = found[index]
    return item?.tab === undefined || (item.name === each.name && item.tab.from === each.from) ? each : { ...each, name: item.name, from: item.tab.from }
  })
  const changed = now.some((each, index) => each !== kept[index])
  useEffect(() => {
    if (changed) onTell?.({ title: now.length === 1 ? now[0]!.name : tab.title, media: now })
  })
  return {
    known: feed !== null || own !== null,
    items: now.map((each, index) => {
      const service = mediaUrl(each.from, live)
      const item: Partial<Media> = found[index] ?? {}
      return { ...each, url: own ?? item.url ?? service, service, waits: item.inbox === true || item.url?.startsWith('blob:') === true }
    }),
  }
}

/**
 * A picture or a video of the feed beside the chat (BTN-2387), or a folded group of pictures in one tab with arrows. The
 * hands and the keys are the viewer's own (`usePictureZoom`); a press on the empty place shows the picture whole. With
 * Area on a drag frames a place to write a remark to (`useMediaPlaces`), one a press of the button or its key.
 */
export function MediaTab({ tab, onClose, onTell }: TabViewProps) {
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const { known, items } = useTabMedia({ tab, onTell })
  const [place, setPlace] = useState(() => Math.min(places.get(tab.ref) ?? 0, Math.max(items.length - 1, 0)))
  const item = items[place]
  const many = items.length > 1
  const image = item?.kind !== 'video'

  const { load, src, address, loaded, broke, again } = useMediaLoad(item?.url ?? null, { known, waits: item?.waits === true, service: item?.service ?? null })
  const held = useHeld(item?.ref ?? '', src ?? '', true)
  const shown = load.is === 'shown' || (image && held.stale !== null)

  const turn = (to: number) => {
    if (to < 0 || to >= items.length) return
    zoom.reset()
    places.set(tab.ref, to)
    setPlace(to)
  }
  const go = (step: 1 | -1) => turn(place + step)
  const zoom = usePictureZoom(root, stage, { picture: image && shown, onTurn: go, onClose: () => {} })
  const { settle } = zoom
  // The next address may hold the picture at another size.
  useEffect(settle, [settle, held.held])
  const pointing = useMediaPlaces({ tab, items, place, load: shown ? 'shown' : load.is, shown, stage, video: image ? null : video, zoom, onTurn: turn })
  const areaOff = !pointing.on && (!shown || !pointing.takes)
  const toggleArea = () => !areaOff && pointing.setOn(!pointing.on)
  usePickKeys(root, (mode) => mode === 'area' && toggleArea(), ['area'])
  /** Whether the press in hand framed an area: the click after it is neither the picture's nor the video's. */
  const framing = useRef(false)

  if (item === undefined || src === null) return <TabFrame status={known ? { is: 'gone', text: t.session.chat.share.goneTip } : { is: 'loading' }} onClose={onClose} />

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || zoom.onKeyDown(event) || event.altKey || event.ctrlKey || event.metaKey) return
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : null
    if (many && step !== null) go(step)
    else if (video !== null && shown && step !== null) shiftFilm(video, step * FILM_STEP)
    // On a button the space bar presses the button.
    else if (video !== null && shown && event.key === ' ' && event.target === root.current) togglePlay(video)
    else return
    event.preventDefault()
  }

  const words = t.card.viewer
  const zoomLabel = zoom.zoomed ? words.whole : words.zoom
  const status = shown ? ({ is: 'ready' } as const) : statusOf(load, address, again)
  return (
    <div
      ref={root}
      tabIndex={0}
      role="group"
      aria-label={item.name}
      className={zoom.zoomed ? 'media-tab viewer--zoomed' : 'media-tab'}
      onKeyDown={onKeyDown}
    >
      <TabFrame
        status={status}
        onClose={onClose}
        tools={
          <>
            {many && (
              <>
                <span className="media-tab__turn turn-strip">
                  <Tool label={words.prev} off={place === 0} onClick={() => go(-1)}><PrevIcon /></Tool>
                  <span className="media-tab__count">{`${place + 1} / ${items.length}`}</span>
                  <Tool label={words.next} off={place === items.length - 1} onClick={() => go(1)}><NextIcon /></Tool>
                </span>
                <span className="media-tab__name" title={item.name}>{item.name}</span>
              </>
            )}
            <span className="file-tools__room" />
            <PickButton mode="area" on={pointing.on} off={areaOff} takes={pointing.takes} tip={t.session.chat.live.point.mediaTip} onPress={toggleArea} />
            {image && <Tool label={zoomLabel} off={!shown} onClick={() => zoom.toggle()}>{zoom.zoomed ? <ZoomOutIcon /> : <ZoomInIcon />}</Tool>}
            <Tipped inline acts tip={words.original}>
              {shown || load.is === 'unshowable' ? (
                <a className="icon-button live-tools__button" href={address ?? src} target="_blank" rel="noreferrer" aria-label={words.original}><OpenOutIcon /></a>
              ) : (
                <span className="icon-button live-tools__button" role="link" aria-disabled="true" aria-label={words.original}><OpenOutIcon /></span>
              )}
            </Tipped>
          </>
        }
        foot={!image && status.is === 'ready' && <FilmRow id={item.ref} video={video} off={!shown} />}
      >
        <div className="media-tab__view" data-glide={pointing.glide || undefined}>
          <div
            ref={stage}
            className={image ? 'viewer__stage viewer__stage--picture' : 'viewer__stage'}
            data-pointing={pointing.hands !== false || undefined}
            // The picture's hands keep the browser from moving the focus itself.
            onPointerDownCapture={() => {
              framing.current = pointing.hands !== false
              root.current?.focus({ preventScroll: true })
            }}
            // The mode is already out by then, and the picture's hands or the video would take it.
            onClickCapture={(event) => framing.current && event.stopPropagation()}
            {...(pointing.hands || (image && shown && zoom.hands))}
          >
            {!shown && <span className="skeleton__block media-tab__wait" />}
            {image ? (
              <HeldPicture
                state={{ ...held, loaded: (url) => { held.loaded(url); loaded() } }}
                url={src}
                hidden={!shown}
                onBroken={() => held.stale === null && broke()}
                alt={item.name}
                className={zoom.glide ? 'viewer__media viewer__media--glide' : 'viewer__media'}
                style={{ transform: zoom.transform }}
                draggable={false}
              />
            ) : (
              <video
                ref={setVideo}
                key={src}
                src={firstFrame(src)}
                className={shown ? 'viewer__media' : 'viewer__next'}
                preload="auto"
                playsInline
                onLoadedMetadata={loaded}
                onError={broke}
                onClick={(event) => pointing.hands === false && togglePlay(event.currentTarget)}
              />
            )}
          </div>
          {pointing.over !== false && <LiveMarks {...pointing.over} />}
        </div>
      </TabFrame>
    </div>
  )
}

function statusOf(load: MediaLoad, address: string | null, again: () => void): TabStatus {
  if (load.is === 'gone') return { is: 'gone', text: t.session.chat.share.goneTip }
  if (load.is === 'error') return { is: 'error', error: load.error, onRetry: again }
  if (load.is !== 'unshowable') return { is: 'ready' }
  const open = address !== null && <a className="button" href={address} target="_blank" rel="noreferrer">{t.card.viewer.original}</a>
  return { is: 'gone', text: t.session.chat.beside.media.unshowable, action: open }
}

function Tool({ label, off, onClick, children }: { label: string; off: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tipped inline acts align="start" tip={label}>
      <button type="button" className="icon-button live-tools__button" aria-label={label} aria-disabled={off || undefined} onClick={() => !off && onClick()}>
        {children}
      </button>
    </Tipped>
  )
}
