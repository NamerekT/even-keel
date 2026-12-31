import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { pagePoint, type FrameInfo, type TabInput } from '../../../src/browser/live.js'
import type { Box } from '../../../src/browser/place.js'
import { appThat } from '../desktop/app.js'
import type { AppTabs } from '../desktop/bridge.js'
import { hearAppTab } from '../desktop/tabs.js'
import { usePlacedTab } from '../desktop/usePlacedTab.js'
import { heldMods, wheelPixels } from './liveInput.js'
import { LiveMarks, usePointing, type ShownMark } from './LiveMarks.js'
import type { PictureHandle } from './LivePicture.js'
import type { PointMode } from './useLivePlaces.js'
import type { PickKeys } from './usePickKeys.js'

interface Props {
  tabs: AppTabs
  id: string
  /** The tab has a page: an empty one leaves its place to ours. */
  shows: boolean
  onInput: (input: TabInput) => void
  onKeys: (on: boolean) => void
  handle: Ref<PictureHandle>
  mode: PointMode | null
  marks: readonly ShownMark[]
  under: Box | null
  onPick: (at: { x: number; y: number }, area?: { width: number; height: number }) => void
  onMark: (id: string) => void
  onPoint: (id: string | null) => void
  onMoved: () => void
  /** The keys of the two modes: with the keyboard in the site, the app hands them back. */
  pickKeys: PickKeys
  onPickKey: (mode: PointMode) => void
}

/**
 * The place of a tab of the desktop app, in the stead of `LivePicture`: the site itself stands there in a view of the app
 * (docs/desktop/tabs.md) and has its mouse and keyboard. Ours are only the pointing at a place, the wheel while the page
 * is on top, and the numbers of the marks, which the app draws inside the site.
 */
export function NativePicture({ tabs, id, shows, onInput, onKeys, handle, mode, marks, under, onPick, onMark, onPoint, onMoved, pickKeys, onPickKey }: Props) {
  const place = useRef<HTMLDivElement>(null)
  const info = useRef<FrameInfo>({ width: 0, height: 0, scale: 1 })
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [cursor, setCursor] = useState('default')
  usePlacedTab({ tabs, id, place, on: shows, pointing: mode !== null, onMoved })

  const boxNow = () => place.current?.getBoundingClientRect() ?? new DOMRect()
  useImperativeHandle(handle, () => ({
    draw: async ({ info: next }) => {
      info.current = next
      setSize((last) => (last.width === next.width && last.height === next.height ? last : { width: next.width, height: next.height }))
    },
    focus: () => {},
    rectOf: ({ x, y, width, height }) => {
      const drawn = boxNow()
      const [across, down] = [drawn.width / (info.current.width || 1), drawn.height / (info.current.height || 1)]
      return new DOMRect(drawn.left + x * across, drawn.top + y * down, width * across, height * down)
    },
    view: boxNow,
    element: () => place.current,
  }), [])

  useEffect(() => {
    appThat('tabKeys', window.evenKeelApp)?.tabs?.keys?.(id, { element: pickKeys.element, area: pickKeys.area })
  }, [id, pickKeys.element, pickKeys.area])

  const told = useRef({ onKeys, onMark, onPoint, onPickKey })
  told.current = { onKeys, onMark, onPoint, onPickKey }
  useEffect(() => {
    const stop = hearAppTab(tabs, id, (news) => {
      if (news.kind === 'keys') told.current.onKeys(news.on)
      if (news.kind === 'pick') told.current.onPickKey(news.mode)
      if (news.kind === 'cursor') setCursor(news.cursor)
      if (news.kind === 'leave') place.current?.closest('.side-panel')?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
      if (news.kind === 'mark') {
        if (news.pressed && news.id !== null) told.current.onMark(news.id)
        else told.current.onPoint(news.id)
      }
    })
    return () => {
      stop()
      told.current.onKeys(false)
    }
  }, [tabs, id])

  const pointOf = (event: { clientX: number; clientY: number }) => pagePoint(info.current, boxNow(), event.clientX, event.clientY)
  const fit = size.width === 0 ? 1 : boxNow().width / size.width
  const pointing = usePointing({ mode, pointOf, fit, onLook: (at) => onInput({ kind: 'look', at }), onPick })
  const lit = pointing.area ?? under
  const drawn = JSON.stringify([marks.map(({ id: mark, n, active }) => ({ id: mark, n, active })), lit])
  useEffect(() => {
    const [all, box] = JSON.parse(drawn)
    tabs.draw(id, all, box)
  }, [tabs, id, drawn])

  const send = useRef(onInput)
  send.current = onInput
  useEffect(() => {
    // The page is on top of the site: React listens to the wheel passively, and the chat behind must not take it.
    const over = place.current!
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return
      event.preventDefault()
      send.current({ kind: 'wheel', ...pointOf(event), ...wheelPixels(event, info.current.height), ...heldMods(event) })
    }
    over.addEventListener('wheel', onWheel, { passive: false })
    return () => over.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div ref={place} className="native-picture" data-shows={shows || undefined} style={mode === null ? { cursor } : undefined}>
      {mode !== null && (
        <>
          <div className="native-picture__point" {...pointing.handlers} />
          <LiveMarks marks={marks} under={null} fit={fit} size={{ width: size.width * fit, height: size.height * fit }} onMark={onMark} onPoint={onPoint} />
        </>
      )}
    </div>
  )
}
