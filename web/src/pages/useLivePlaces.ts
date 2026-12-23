import { useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { PageState, TabInput } from '../../../src/browser/live.js'
import { MAX_MARKS, type Box, type PickedPlace, type TabPlace } from '../../../src/browser/place.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { fromLayerAbove } from '../ui/layers.js'
import { ChatPlacesLink, usePlacesField, type MarkSpot } from './chatPlaces.js'
import type { ShownMark } from './LiveMarks.js'
import type { PictureHandle } from './LivePicture.js'
import { newBlockId, shotName, type PlaceBlock } from './replyBlocks.js'

/** How a person points at a place of the page: an element under the pointer, or a frame drawn over a part. */
export type PointMode = 'element' | 'area'

/** What has an Escape of its own while a mode is on: the window of a remark, the fields of the panel, the commands' menu. */
const OWN_ESCAPE = '.reply-editor, .live-tools__address, .panel-tab__field, .chat:has(.chat__commands-list)'
/** What a phone's quote of an area names, of all that is inside. */
const QUOTED_ITEMS = 4

interface Options {
  tab: { ref: string; title: string }
  page: PageState | null
  /** The input goes somewhere. */
  live: boolean
  /** The tab has no page to show. */
  over: boolean
  /** Another value for each new watch of the tab: it knows no marks yet. */
  watch: string
  input: (input: TabInput) => void
  picture: RefObject<PictureHandle | null>
}

/** The places of the tab's page that a person points at (BTN-2222): the two modes, the marks on the picture, and their part of `ChatPlaces`. */
export function useLivePlaces({ tab, page, live, over, watch, input, picture }: Options) {
  const places = useContext(ChatPlacesLink)
  const field = usePlacesField()
  const coarse = useCoarsePointer()
  const [wanted, setMode] = useState<PointMode | null>(null)
  const can = field !== null && !over
  const mode = can ? wanted : null
  useEffect(() => {
    if (!can) setMode(null)
  }, [can])

  /** The place asked about, lit up until the answer. */
  const [asked, setAsked] = useState<{ id: string; box: Box | null } | null>(null)
  /** Just picked: its mark is not told of yet. */
  const [fresh, setFresh] = useState<{ id: string; box: Box } | null>(null)
  const ids = useRef(new Set<string>())
  useEffect(() => {
    if (live && mode !== null) return
    ids.current.clear()
    setAsked(null)
  }, [live, mode])

  const own = coarse ? [] : (field?.marks ?? []).filter((mark) => mark.ref === tab.ref).slice(-MAX_MARKS)
  const known = own.map(({ id }) => id).join(' ')
  const marked = useRef(false)
  useEffect(() => {
    marked.current = false
  }, [watch])
  useEffect(() => {
    if (own.length === 0 && !marked.current) return
    marked.current = own.length > 0
    input({ kind: 'marks', marks: own.map(({ id, anchor }) => ({ id, anchor })) })
  }, [known, watch])

  const spotOf = (id: string): { box: Box | null; seen: boolean } | undefined =>
    page?.spots.find((spot) => spot.id === id) ?? (fresh?.id === id ? { box: fresh.box, seen: true } : undefined)
  const marks = own.flatMap(({ id, n, words }): ShownMark[] => {
    const spot = spotOf(id)
    return spot === undefined || spot.box === null || !spot.seen ? [] : [{ id, n, words, box: spot.box, active: field?.active === id }]
  })

  const latest = {
    over: () => over,
    where: (id: string): MarkSpot | undefined => {
      const spot = spotOf(id)
      if (spot === undefined || picture.current === null) return undefined
      return { box: spot.box === null ? null : picture.current.rectOf(spot.box), seen: spot.seen }
    },
    view: () => picture.current?.view() ?? new DOMRect(),
    show: (id: string) => input({ kind: 'show', id }),
  }
  const now = useRef(latest)
  now.current = latest
  useLayoutEffect(
    () =>
      places?.setTab({
        ref: tab.ref,
        over: () => now.current.over(),
        where: (id) => now.current.where(id),
        view: () => now.current.view(),
        show: (id) => now.current.show(id),
      }),
    [places, tab.ref],
  )
  const onMoved = () => places?.moved()
  useLayoutEffect(onMoved, [page?.spots, fresh, over])

  useEffect(() => {
    if (mode === null) return
    const leave = (event: KeyboardEvent) => {
      const { target } = event
      if (event.key !== 'Escape' || event.isComposing || (target instanceof Element && target.closest(OWN_ESCAPE) !== null)) return
      if (fromLayerAbove(picture.current?.element() ?? null, target)) return
      // The chat's window would close by the same key.
      event.preventDefault()
      event.stopPropagation()
      setMode(null)
    }
    window.addEventListener('keydown', leave, true)
    return () => window.removeEventListener('keydown', leave, true)
  }, [mode])

  const onPick = (at: { x: number; y: number }, area?: { width: number; height: number }) => {
    const id = newBlockId()
    ids.current.add(id)
    setAsked({ id, box: area === undefined ? page?.under ?? null : { ...at, ...area } })
    input({ kind: 'point', id, ...at, ...(area && { area }) })
  }
  const onPlace = ({ id, place }: PickedPlace, jpeg: Uint8Array<ArrayBuffer>) => {
    if (!ids.current.delete(id)) return
    setAsked((last) => (last?.id === id ? null : last))
    if (place === null || places === null) return
    const shot = jpeg.length === 0 ? undefined : new File([jpeg], shotName(id), { type: 'image/jpeg' })
    if (coarse) {
      // The chat under the panel takes no focus until the panel is gone.
      flushSync(() => {
        setMode(null)
        places.uncover()
      })
      places.field?.quote(placeQuote(tab.ref, place, shot?.name))
      if (shot !== undefined) places.field?.attach([shot])
      return
    }
    const block: PlaceBlock = { id, kind: 'place', quote: placeWords(place), reply: '', tab, on: place, ...(shot && { shot }) }
    setFresh({ id, box: place.box })
    places.field?.start(block)
  }

  return {
    /** Whether a remark has where to go. */
    takes: field !== null,
    mode,
    setMode,
    marks,
    under: asked?.box ?? (mode === 'element' ? page?.under ?? null : null),
    onPick,
    onPlace,
    onMark: (id: string) => field?.open(id),
    onPoint: (id: string | null) => field?.point(id),
    onMoved,
  }
}

const px = (value: number) => String(Math.round(value) || 0)
const sizeOf = ({ width, height }: { width: number; height: number }) => `${px(width)}×${px(height)}`
const line = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The place in a few words, over the remark to it. */
export function placeWords({ of, text, role, box }: TabPlace): string {
  const words = t.session.chat.live.point
  if (of === 'area') return words.areaOf(sizeOf(box))
  return line(text) || line(role) || words.elementOf(sizeOf(box))
}

/** A phone's remark: the place in three lines for the message field, where the person sees them and may cut them. */
export function placeQuote(tab: string, { of, title, url, page, scroll, box, on, role, text, items, more }: TabPlace, shot: string | undefined): string {
  const { quote, elementOf, areaOf } = t.session.chat.live.point
  const left = items.length + more - QUOTED_ITEMS
  const inside = [...items.slice(0, QUOTED_ITEMS).map(line), ...(left > 0 ? [quote.more(left)] : [])]
  const place = of === 'area' ? [areaOf(sizeOf(box)), ...inside] : [elementOf(line(text) === '' ? line(role) || sizeOf(box) : `“${line(text)}”`), ...(on === null ? [] : [on])]
  return [
    `${quote.page(line(title), line(url))}. ${quote.view(tab, sizeOf(page), `${px(scroll.x)},${px(scroll.y)}`)}`,
    place.join(', '),
    [...(shot === undefined ? [] : [quote.shot(shot)]), quote.data].join('. '),
  ].join('\n')
}
