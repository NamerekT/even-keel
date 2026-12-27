import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n/index.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { useNarrow } from '../layout/useNarrow.js'
import { CloseIcon, NextIcon, OpenOutIcon, PrevIcon, SidePanelIcon, ZoomInIcon, ZoomOutIcon } from '../ui/icons.js'
import { canCopy, useCopied } from '../ui/useCopied.js'
import { HeldPicture, useHeld } from './HeldPicture.js'
import { InboxImage } from './InboxImage.js'
import { usePictureZoom } from './usePictureZoom.js'

const COPIED_MS = 2000

export interface Media {
  kind: 'image' | 'video'
  name: string
  url: string
  /** A file the user sent, given by the service only once the transcript names it (`InboxImage` retries it). */
  inbox?: boolean
  /** What a tab beside the chat knows it by (`TabMedia`); absent — nothing to open it again with. */
  tab?: { ref: string; from: string }
}

interface Props {
  items: Media[]
  index: number
  onIndex: (index: number) => void
  onClose: () => void
  /** Moves the file on view into the chat's side panel (BTN-2387); absent — there is none. */
  onBeside?: (index: number) => void
}

/**
 * A picture or a video over the whole window, with the neighbours by the arrows, the keys and a swipe. The arrows are
 * in a pill on a wide screen and at the window's sides on a narrow one (BTN-1706). The name, the pill and Open are a
 * dock held to the window's bottom, the file fitted into the stage above it, so they stand still for any file (BTN-1713).
 * A picture zooms over the whole room above the dock (EKR-213).
 */
export function MediaViewer({ items, index, onIndex, onClose, onBeside }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closer = useRef<HTMLButtonElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const item = items[index]!
  const picture = item.kind === 'image'
  const prev = index > 0 ? index - 1 : null
  const next = index < items.length - 1 ? index + 1 : null
  const counter = items.length > 1 ? `${index + 1} / ${items.length}` : null
  const narrow = useNarrow()

  // Only a turn made here shows another picture whole: an index or an address changed from outside is the same picture
  // in a list built again (BTN-1425, BTN-1904).
  const go = (to: number | null) => {
    if (to === null) return
    zoom.reset()
    onIndex(to)
  }
  const zoom = usePictureZoom(dialog, stage, { picture, onTurn: (step) => go(step === 1 ? next : prev), onClose })
  const { zoomed, settle } = zoom
  // The stage of a picture tells a click from a drag by itself.
  const backdrop = useBackdropClose(
    dialog,
    () => (zoomed ? zoom.reset(true) : onClose()),
    {
      also: (target) =>
        ['viewer__figure', 'viewer__dock', 'viewer__controls'].some((name) => target.classList.contains(name)) ||
        (!picture && target.classList.contains('viewer__stage')),
    },
  )

  const [back] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    closer.current?.focus()
    return () => back?.focus()
  }, [back])

  const held = useHeld(item.name, item.url)
  // The next address may hold the picture at another size.
  useEffect(settle, [settle, held.held])

  const zoomLabel = zoomed ? t.card.viewer.whole : t.card.viewer.zoom

  return (
    <dialog
      ref={dialog}
      className={zoomed ? 'viewer viewer--zoomed' : 'viewer'}
      aria-label={item.name}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLVideoElement || zoom.onKeyDown(event)) return
        if (event.key === 'ArrowLeft') go(prev)
        else if (event.key === 'ArrowRight') go(next)
      }}
      {...backdrop}
    >
      <button ref={closer} type="button" className="viewer__close" aria-label={t.card.viewer.close} title={t.card.viewer.close} onClick={onClose}>
        <CloseIcon />
      </button>
      {narrow && prev !== null && (
        <button type="button" className="viewer__nav viewer__nav--prev turn-strip"aria-label={t.card.viewer.prev} title={t.card.viewer.prev} onClick={() => go(prev)}>
          <PrevIcon />
        </button>
      )}
      <figure className="viewer__figure">
        <div ref={stage} className={picture ? 'viewer__stage viewer__stage--picture' : 'viewer__stage'} {...(picture && zoom.hands)}>
          {picture ? (
            <HeldPicture
              state={held}
              url={item.url}
              Picture={item.inbox ? InboxImage : 'img'}
              alt={item.name}
              className={zoom.glide ? 'viewer__media viewer__media--glide' : 'viewer__media'}
              style={{ transform: zoom.transform }}
              draggable={false}
            />
          ) : (
            <video key={item.url} src={item.url} className="viewer__media" controls autoPlay playsInline />
          )}
        </div>
        <figcaption className="viewer__dock">
          <FileName name={item.name} />
          {narrow ? (
            <div className={counter ? 'viewer__controls turn-strip' : 'viewer__controls viewer__controls--alone turn-strip'}>
              {picture && (
                <button type="button" className="viewer__zoom viewer__zoom--icon" aria-label={zoomLabel} title={zoomLabel} onClick={() => zoom.toggle()}>
                  {zoomed ? <ZoomOutIcon /> : <ZoomInIcon />}
                </button>
              )}
              {counter && <span className="viewer__counter viewer__counter--plaque">{counter}</span>}
              <a className="viewer__open viewer__open--icon" href={item.url} target="_blank" rel="noreferrer" aria-label={t.card.viewer.original} title={t.card.viewer.original}>
                <OpenOutIcon />
              </a>
            </div>
          ) : (
            <div className={counter ? 'viewer__controls turn-strip' : 'viewer__controls viewer__controls--alone turn-strip'}>
              {picture && (
                <button type="button" className="viewer__zoom" onClick={() => zoom.toggle()}>
                  {zoomed ? <ZoomOutIcon /> : <ZoomInIcon />}
                  {zoomLabel}
                </button>
              )}
              {counter && (
                <div className="viewer__pill">
                  <button type="button" className="viewer__step" aria-label={t.card.viewer.prev} title={t.card.viewer.prev} disabled={prev === null} onClick={() => go(prev)}>
                    <PrevIcon />
                  </button>
                  <span className="viewer__counter">{counter}</span>
                  <button type="button" className="viewer__step" aria-label={t.card.viewer.next} title={t.card.viewer.next} disabled={next === null} onClick={() => go(next)}>
                    <NextIcon />
                  </button>
                </div>
              )}
              <div className="viewer__ways">
                <a className="viewer__open" href={item.url} target="_blank" rel="noreferrer" title={t.card.viewer.original}>
                  <OpenOutIcon />
                  {t.card.viewer.open}
                </a>
                {onBeside !== undefined && item.tab !== undefined && (
                  <button type="button" className="viewer__open" onClick={() => onBeside(index)}>
                    <SidePanelIcon />
                    {t.card.viewer.beside}
                  </button>
                )}
              </div>
            </div>
          )}
        </figcaption>
      </figure>
      {narrow && next !== null && (
        <button type="button" className="viewer__nav viewer__nav--next turn-strip"aria-label={t.card.viewer.next} title={t.card.viewer.next} onClick={() => go(next)}>
          <NextIcon />
        </button>
      )}
    </dialog>
  )
}

/** A file name cut in its middle: the stem takes the ellipsis, the extension stays in sight. A press copies the whole name. */
function FileName({ name }: { name: string }) {
  const [stem, ext] = splitName(name)
  const { copied, press } = useCopied(COPIED_MS)
  const clipboard = canCopy()
  const parts = (
    <>
      <span className="viewer__name-stem">{stem}</span>
      {ext && <span className="viewer__name-ext">{ext}</span>}
    </>
  )
  if (!clipboard) return <span className="viewer__name" title={name}>{parts}</span>
  return (
    <button type="button" className="viewer__name viewer__name--copy" title={`${name}\n${t.card.viewer.copyName}`} aria-label={`${name}: ${t.card.viewer.copyName}`} onClick={() => press(name)}>
      {parts}
      {copied && <span className="viewer__name-copied">{t.common.commandCopied}</span>}
    </button>
  )
}

/** The stem and the extension of a name: a dot inside its last folder, not at its start. */
export function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  const base = name.lastIndexOf('/') + 1
  return dot > base ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}
