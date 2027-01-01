/**
 * Files of the person's own device opened beside the chat: by the start screen's button (BTN-2382), or dropped on the
 * panel (BTN-2797).
 */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { Band } from '../ui/blocks.js'
import { CloseIcon } from '../ui/icons.js'
import { carriesOwnFiles, takenFiles } from './chatFiles.js'
import { focusMedia } from './chatMedia.js'
import { tabId } from './chatTabs.js'
import { carriedDownload, carriesDownload } from './downloadCarry.js'
import { openedTab } from './openedFiles.js'
import type { PanelStartState } from './startFiles.js'
import type { ChatPanelState } from './useChatPanel.js'
import { placeInPanel, type Carry } from './useTileDrag.js'

/** Of the last files taken: those not read and those the page cannot show. */
export interface LeftOut {
  unread: string[]
  unshown: string[]
}

/** `view` — the tab the line is told over, `null` — the start screen. */
type Told = LeftOut & { chat: string; view: string | null }

const viewOf = ({ active }: ChatPanelState): string | null => (active === null ? null : tabId(active))

export function useOwnFiles(panel: ChatPanelState, start: PanelStartState | null) {
  const [told, setTold] = useState<Told | null>(null)
  const latest = useRef(panel)
  latest.current = panel
  const view = viewOf(panel)
  const isHere = (each: Told) => each.chat === panel.chat && each.view === view

  // Once another view is up, it is not told again on the way back.
  useEffect(() => {
    setTold((was) => (was === null || isHere(was) ? was : null))
  }, [panel.chat, view])

  /** Into the message field and into tabs, from the place `at` of the strip; the last is on view. */
  const take = async (given: File[] | (() => Promise<File>), frame: HTMLElement | null, at?: number): Promise<void> => {
    if (start === null) return
    setTold(null)
    const { chat } = panel
    let files: File[]
    try {
      files = typeof given === 'function' ? [await given()] : given
    } catch (error) {
      if (panel.isOf(chat)) start.refuse(noticeOf(error))
      return
    }
    if (!panel.isOf(chat)) return
    const { added, unread } = await start.attach(files)
    if (!panel.isOf(chat)) return
    const tabs = added.map((file) => ({ file, tab: openedTab(file) }))
    const unshown = tabs.flatMap(({ file, tab }) => (tab === null ? [file.name] : []))
    const shown = tabs.flatMap(({ tab }) => (tab === null ? [] : [tab]))
    const last = shown.at(-1)
    if (unread.length + unshown.length > 0) setTold({ chat, view: last === undefined ? viewOf(latest.current) : tabId(last), unread, unshown })
    shown.forEach((tab, index) => panel.open(tab, at === undefined ? undefined : at + index))
    if (last?.kind === 'media') focusMedia(frame)
  }

  return { left: told !== null && isHere(told) ? told : null, take, dismiss: () => setTold(null) }
}

/**
 * Files of the computer, or a row of the downloads, dragged over the panel: its start screen takes them anywhere, a tab
 * on view only over the head, where they get a place between two tabs. `carry` shows that place as it does for a tile of
 * the feed.
 */
export function usePanelDrop(on: boolean, onStart: boolean, onFiles: (files: File[] | (() => Promise<File>), side: Element, at?: number) => void) {
  const [over, setOver] = useState<{ at?: number } | null>(null)

  const placeOf = (event: DragEvent<HTMLElement>): { at?: number } | null => {
    const types = [...event.dataTransfer.types]
    if (!on || !(carriesOwnFiles(types) || carriesDownload(types))) return null
    const place = placeInPanel({ x: event.clientX, y: event.clientY }, event.currentTarget)
    return onStart || place.at !== undefined ? place : null
  }
  const follow = (event: DragEvent<HTMLElement>) => {
    const place = placeOf(event)
    if (place !== null) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
    setOver((was) => (was !== null && place !== null && was.at === place.at ? was : place))
  }
  const carry: Carry | null = on && over !== null ? { there: null, target: over } : null

  return {
    carry,
    handlers: {
      onDragEnter: follow,
      onDragOver: follow,
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null)
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        const place = placeOf(event)
        setOver(null)
        if (place === null) return
        event.preventDefault()
        const download = carriedDownload(event.dataTransfer)
        if (download !== null) return onFiles(download, event.currentTarget, place.at)
        const files = takenFiles(event.dataTransfer.items, null)
        if (files.length > 0) onFiles(files, event.currentTarget, place.at)
      },
    },
  }
}

const Lines = ({ left: { unread, unshown } }: { left: LeftOut }) => (
  <>
    {unread.length > 0 && <p>{t.session.chat.beside.start.unread(unread)}</p>}
    {unshown.length > 0 && <p>{t.session.chat.beside.start.unshown(unshown)}</p>}
  </>
)

/** On the start screen. */
export const LeftNotice = ({ left }: { left: LeftOut }) => (
  <div className="notice panel-start__left" role="status">
    <Lines left={left} />
  </div>
)

/** Over the tab on view, which stays until the person closes the line or looks elsewhere. */
export const LeftBand = ({ left, onClose }: { left: LeftOut; onClose: () => void }) => (
  <div className="side-panel__left" role="status">
    <Band
      tone="note"
      className="panel-start__left"
      action={
        <button type="button" className="icon-button icon-button--dense" aria-label={t.common.close} onClick={onClose}>
          <CloseIcon />
        </button>
      }
    >
      <Lines left={left} />
    </Band>
  </div>
)
