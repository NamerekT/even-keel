import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { isMac } from '../hotkeys/combo.js'
import { t } from '../i18n/index.js'
import { SidePanelIcon } from '../ui/icons.js'
import { focusMedia } from './chatMedia.js'
import { tabId, type ChatTab } from './chatTabs.js'
import { tabOfFile, useChatFiles, type ChatFile } from './feedFiles.js'
import { edgeAt, tabPlace, within, type EdgeWatch, type Point, type Side } from './tileDrop.js'
import { liftGhost, type Ghost } from './tileGhost.js'
import type { ChatPanelState } from './useChatPanel.js'
import './tileDrag.css'

/** A press that strayed less than this, px, stays a press. */
const GRIP = 6

/** What a tile opens beside the chat: a tab ready to open, or a file, whose tab its opener chooses. */
export type Carried = { tab: ChatTab } | { file: ChatFile }

export interface TileLift {
  /** A press on a tile: carried on, it lifts the tile. */
  begin(event: ReactPointerEvent<HTMLElement>, carried: Carried): void
  beside(carried: Carried): void
}

/** `null` — tiles are not carried here: a phone, or no side panel around. */
export const TileLiftContext = createContext<TileLift | null>(null)

/** Where the tile would open if it were let go now: at an edge of a chat with no panel, or in the panel, `at` a place in its strip. */
export type Target = { side: Side } | { side?: undefined; at?: number }

export interface Carry {
  /** `tabId` of the tab that shows it already. */
  there: string | null
  target: Target | null
}

const onMac = () => isMac(navigator as Navigator & { userAgentData?: { platform?: string } })

/**
 * The props that let a tile be carried beside the chat, or pressed with Ctrl to go there at once; `null` — there is
 * nothing to open again. The tip has the name, and under it how to do it.
 */
export function useLift(carried: Carried | null, name: string, kind: 'one' | 'group' | 'file' = 'one') {
  const lift = useContext(TileLiftContext)
  if (lift === null || carried === null) return { title: name }
  const words = t.session.chat.beside.drop
  const mac = onMac()
  const mod = mac ? 'Cmd' : 'Ctrl'
  return {
    title: `${name}\n${kind === 'file' ? words.fileHint : kind === 'group' ? words.groupHint(mod) : words.hint(mod)}`,
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => lift.begin(event, carried),
    // The press of a file opens it beside the chat with no key too.
    onClickCapture: (event: MouseEvent) => {
      if ('file' in carried || !(mac ? event.metaKey : event.ctrlKey)) return
      event.preventDefault()
      event.stopPropagation()
      lift.beside(carried)
    },
    // The browser's own drag of a picture would take the pointer.
    onDragStart: (event: DragEvent) => event.preventDefault(),
  }
}

/** The dragging of tiles over the window `frame`: what the tiles call, and what is carried now. */
export function useTileDrag(frame: RefObject<HTMLElement | null>, panel: ChatPanelState, narrow: boolean): { lift: TileLift | null; carry: Carry | null } {
  const files = useChatFiles()
  const [carry, setCarry] = useState<Carry | null>(null)
  const now = useRef({ panel, files })
  now.current = { panel, files }
  const letGo = useRef<(() => void) | null>(null)
  useEffect(() => () => letGo.current?.(), [])

  // One value for the life of the window: the feed is not rendered anew for it.
  const lift = useMemo<TileLift>(() => {
    const open = (carried: Carried, at?: number): Promise<void> | undefined => {
      const { panel, files } = now.current
      const place = at === undefined ? [] : ([at] as const)
      if ('file' in carried) return files?.open(carried.file, ...place)
      panel.open(carried.tab, ...place)
      focusMedia(frame.current)
      return undefined
    }
    return {
      beside: (carried) => void open(carried),
      begin: (event, carried) => {
        const room = frame.current
        const pressed = event.currentTarget
        // On a Mac a press with Ctrl is the menu's.
        if (room === null || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || (event.ctrlKey && onMac())) return
        letGo.current?.()
        const { pointerId } = event
        const from: Point = { x: event.clientX, y: event.clientY }
        const watch: EdgeWatch = { from: from.x, ready: new Set(), side: null }
        const listening = new AbortController()
        const { signal } = listening
        let ghost: Ghost | null = null
        let target: Target | null = null
        let there: string | null = null

        const take = () => {
          ghost = liftGhost(pressed.closest<HTMLElement>('.thumb-item') ?? pressed, room)
          room.dataset.lifting = ''
          room.setPointerCapture(pointerId)
          const { tabs } = now.current.panel
          const open = 'file' in carried ? tabOfFile(tabs, carried.file) : tabs.find((each) => tabId(each) === tabId(carried.tab))
          there = open === undefined ? null : tabId(open)
          window.addEventListener('keydown', escape, { capture: true, signal })
          setCarry({ there, target: null })
        }
        const move = (next: PointerEvent) => {
          if (next.pointerId !== pointerId) return
          // Let go where the page could not hear it.
          if (next.buttons === 0) return end(false)
          const point = { x: next.clientX, y: next.clientY }
          if (ghost === null && Math.hypot(point.x - from.x, point.y - from.y) < GRIP) return
          if (ghost === null) take()
          ghost?.move(point)
          const to = targetAt(point, room, now.current.panel, watch, there !== null)
          if (to?.side === target?.side && (to === null) === (target === null) && placeOf(to) === placeOf(target)) return
          target = to
          setCarry({ there, target })
        }
        const end = (dropped: boolean, released = false) => {
          listening.abort()
          letGo.current = null
          if (ghost === null) return
          delete room.dataset.lifting
          setCarry(null)
          swallowClick(released)
          if (!dropped || target === null) return ghost.home()
          const { panel } = now.current
          if (target.side !== undefined && target.side !== panel.place.side) panel.setPlace({ ...panel.place, side: target.side })
          const opening = open(carried, placeOf(target))
          // The browser may take a second to open a page: the tile stays faded till its tab is there.
          if (opening === undefined) ghost.remove()
          else {
            const lifted = ghost
            lifted.hide()
            opening.finally(lifted.remove).catch(() => {})
          }
        }
        const escape = (event: KeyboardEvent) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopImmediatePropagation()
          end(false)
        }
        window.addEventListener('pointermove', move, { signal })
        window.addEventListener('pointerup', (event) => event.pointerId === pointerId && end(true, true), { signal })
        window.addEventListener('pointercancel', (event) => event.pointerId === pointerId && end(false, true), { signal })
        window.addEventListener('blur', () => end(false), { signal })
        letGo.current = () => {
          listening.abort()
          letGo.current = null
          delete room.dataset.lifting
          ghost?.remove()
        }
      },
    }
  }, [frame])

  return { lift: narrow ? null : lift, carry }
}

const placeOf = (target: Target | null): number | undefined => (target === null || target.side !== undefined ? undefined : target.at)

function targetAt(point: Point, room: HTMLElement, panel: ChatPanelState, watch: EdgeWatch, there: boolean): Target | null {
  if (!panel.shown) {
    watch.side = edgeAt(watch, point, room.getBoundingClientRect())
    return watch.side === null ? null : { side: watch.side }
  }
  const side = room.querySelector('.side-panel')
  if (side === null || !within(point, side.getBoundingClientRect())) return null
  // The small chat lies over the panel that takes the whole window.
  const chat = room.querySelector('.transcript__chat')
  if (panel.full && !panel.folded && chat !== null && within(point, chat.getBoundingClientRect())) return null
  const head = side.querySelector('.side-panel__head')
  if (there || head === null || point.y > head.getBoundingClientRect().bottom) return {}
  return { at: tabPlace(point.x, [...side.querySelectorAll('.panel-tab')].map((each) => each.getBoundingClientRect())) }
}

/** The click that the end of a drag brings is no press, on whatever the button is let go. `released` — it is up already. */
function swallowClick(released: boolean): void {
  const quiet = new AbortController()
  const { signal } = quiet
  const soon = () => setTimeout(() => quiet.abort(), 0)
  window.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true, signal })
  // Let go out of the window, the button is never heard: the next press is a press.
  window.addEventListener('pointerdown', () => quiet.abort(), { capture: true, signal })
  if (released) soon()
  else window.addEventListener('pointerup', soon, { capture: true, signal })
}

/** Where a carried tile may be let go; `over` — it would open here now. */
export function DropZone({ at, over, label }: { at: Side | 'panel'; over: boolean; label: string }) {
  return (
    <div className={`drop-zone drop-zone--${at}${over ? ' drop-zone--over' : ''}`} aria-hidden="true">
      <SidePanelIcon />
      <span>{label}</span>
    </div>
  )
}
