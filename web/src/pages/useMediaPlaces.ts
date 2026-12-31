import { useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { Box } from '../../../src/browser/place.js'
import type { MediaPlace } from '../../../src/sessions/page-note.js'
import { formatClock } from '../format.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { ChatPlacesLink, usePlacesField, type MarkSpot, type MediaMark } from './chatPlaces.js'
import type { TabMedia } from './chatTabs.js'
import { stopFilmAt } from './FilmRow.js'
import { usePointing, type ShownMark } from './LiveMarks.js'
import { cropOf, frameReady } from './mediaCrop.js'
import { cropName, newBlockId, type MediaBlock } from './replyBlocks.js'
import type { MediaLoad } from './useMediaLoad.js'
import type { usePictureZoom } from './usePictureZoom.js'
import { usePointEscape } from './usePointEscape.js'

/** How far from its moment a video still shows a remark, s: a step of the row under the frame. */
const SAME_MOMENT = 0.11

type Zoom = ReturnType<typeof usePictureZoom>
type Placed = NonNullable<ReturnType<Zoom['placed']>>

interface Options {
  tab: { ref: string; title: string }
  items: readonly TabMedia[]
  /** Which of them is on view. */
  place: number
  load: MediaLoad['is']
  shown: boolean
  stage: RefObject<HTMLElement | null>
  video: HTMLVideoElement | null
  zoom: Zoom
  onTurn: (to: number) => void
}

/**
 * The areas of the tab's picture or video that a person frames and writes remarks to (BTN-2388): the mode, the marks and
 * their part of `ChatPlaces`, as `useLivePlaces` is for a page. An area is kept in the file's own pixels, so its mark
 * holds its place at any zoom; one of a video belongs to its moment.
 */
export function useMediaPlaces({ tab, items, place, load, shown, stage, video, zoom, onTurn }: Options) {
  const places = useContext(ChatPlacesLink)
  const field = usePlacesField()
  const coarse = useCoarsePointer()
  const item = items[place]
  const [wanted, setOn] = useState(false)
  const can = field !== null && (load === 'loading' || load === 'shown')
  const on = can && wanted
  useEffect(() => {
    if (!can) setOn(false)
  }, [can])

  const [at, setAt] = useState<(Placed & { glide: boolean }) | null>(null)
  const drawn = useRef(zoom.transform)
  const measure = () => {
    const next = shown ? zoom.placed() : null
    // The marks glide with the picture, and only then: the stage may have changed its size.
    const glide = drawn.current !== zoom.transform && zoom.glide
    drawn.current = zoom.transform
    setAt((last) => (last !== null && next !== null && samePlace(last, next) ? last : next && { ...next, glide }))
  }
  const measureNow = useRef(measure)
  measureNow.current = measure
  useLayoutEffect(measure)
  useEffect(() => {
    if (stage.current === null) return
    const sizes = new ResizeObserver(() => measureNow.current())
    sizes.observe(stage.current)
    return () => sizes.disconnect()
  }, [stage, shown])

  const still = useStillMoment(video)
  const isHere = (media: MediaPlace): boolean => item?.ref === media.ref && (media.at === undefined || (still !== null && Math.abs(still - media.at) < SAME_MOMENT))

  /** Where a box of the file's pixels is in the stage. A picture just sent may come back from the service at another `size`. */
  const inStage = ({ x, y, width, height }: Box, { rect }: Placed, size: MediaPlace['size']): Box => {
    const by = rect.width / size.width
    return { x: rect.x + x * by, y: rect.y + y * by, width: width * by, height: height * by }
  }
  const isSeen = ({ x, y, width, height }: Box, { stage: { width: right, height: bottom } }: Placed) => x < right && y < bottom && x + width > 0 && y + height > 0

  const known = (field?.marks ?? []).filter((mark): mark is MediaMark => 'media' in mark)
  const marks = coarse || at === null ? [] : known.filter(({ media }) => isHere(media)).flatMap(({ id, n, words, media }): ShownMark[] => {
    const box = inStage(media.box, at, media.size)
    return isSeen(box, at) ? [{ id, n, words, box, active: field?.active === id }] : []
  })

  /** Just framed: its mark is not told of yet. */
  const fresh = useRef<{ id: string; media: MediaPlace } | null>(null)
  const mediaOf = (id: string) => known.find((mark) => mark.id === id)?.media ?? (fresh.current?.id === id ? fresh.current.media : undefined)

  const latest = {
    pictures: () => items.map(({ ref }) => ref),
    over: () => items.length === 1 && (load === 'error' || load === 'unshowable'),
    where: (id: string): MarkSpot | undefined => {
      const media = mediaOf(id)
      if (media === undefined) return undefined
      if (item?.ref === media.ref && load === 'gone') return { box: null, seen: false }
      if (at === null || stage.current === null || !isHere(media)) return { box: null, seen: false, away: true }
      const box = inStage(media.box, at, media.size)
      const { left, top } = stage.current.getBoundingClientRect()
      return { box: new DOMRect(left + box.x, top + box.y, box.width, box.height), seen: isSeen(box, at) }
    },
    view: () => stage.current?.getBoundingClientRect() ?? new DOMRect(),
    show: (id: string) => {
      const media = mediaOf(id)
      const to = media === undefined ? -1 : items.findIndex(({ ref }) => ref === media.ref)
      if (media === undefined || to < 0) return
      if (media.at !== undefined) stopFilmAt(media.ref, to === place ? video : null, media.at)
      if (to !== place) onTurn(to)
      else zoom.reset(true)
    },
  }
  const now = useRef(latest)
  now.current = latest
  useLayoutEffect(
    () =>
      places?.setTab({
        ref: tab.ref,
        pictures: () => now.current.pictures(),
        over: () => now.current.over(),
        where: (id) => now.current.where(id),
        view: () => now.current.view(),
        show: (id) => now.current.show(id),
      }),
    [places, tab.ref],
  )
  useLayoutEffect(() => places?.moved(), [places, at, still, load, item?.ref])

  usePointEscape(on, () => stage.current, () => setOn(false))

  /** Framed, until its piece is cut. */
  const [asked, setAsked] = useState<Box | null>(null)
  const onPick = async (corner: { x: number; y: number }, size?: { width: number; height: number }) => {
    const media = stage.current?.querySelector<HTMLImageElement | HTMLVideoElement>('.viewer__media')
    if (item === undefined || size === undefined || at === null || !media || places === null) return
    const box = { ...corner, ...size }
    const id = newBlockId()
    setAsked(box)
    // One area a press of the button or its key (BTN-2701).
    setOn(false)
    if (video !== null) await frameReady(video)
    const area: MediaPlace = { kind: item.kind, ref: item.ref, name: item.name, size: at.source, box, ...(video !== null && { at: video.currentTime }) }
    const shot = await cropOf(media, box, cropName(id))
    setAsked(null)
    if (coarse) {
      // The chat under the panel takes no focus until the panel is gone.
      flushSync(() => places.uncover())
      places.field?.quote(mediaQuote(area, shot?.name))
      if (shot !== undefined) places.field?.attach([shot])
      return
    }
    const block: MediaBlock = {
      id,
      kind: 'media',
      quote: item.name,
      reply: '',
      tab: { ref: tab.ref, title: tab.title, media: items.map(({ kind, name, ref, from }) => ({ kind, name, ref, from })) },
      on: area,
      ...(shot && { shot }),
    }
    fresh.current = { id, media: area }
    places.field?.start(block)
  }

  const pointOf = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    if (at === null || stage.current === null) return { x: 0, y: 0 }
    const { left, top } = stage.current.getBoundingClientRect()
    const { rect, source } = at
    const within = (value: number, most: number) => Math.min(Math.max(value, 0), most)
    return { x: within(((clientX - left - rect.x) / rect.width) * source.width, source.width), y: within(((clientY - top - rect.y) / rect.height) * source.height, source.height) }
  }
  const pointing = usePointing({ mode: on && at !== null ? 'area' : null, pointOf, fit: at === null ? 1 : at.rect.width / at.source.width, onLook: () => {}, onPick: (corner, size) => void onPick(corner, size) })
  const { onPointerDown } = pointing.handlers
  const under = pointing.area ?? asked

  return {
    /** Whether a remark has where to go. */
    takes: field !== null,
    on,
    setOn,
    /** For the stage while an area may be framed, in place of the picture's own hands. */
    hands: on && at !== null && {
      ...pointing.handlers,
      onPointerDown: (event: Parameters<typeof onPointerDown>[0]) => {
        if (event.button === 0) video?.pause()
        onPointerDown(event)
      },
      onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    },
    glide: at?.glide === true,
    /** What lies over the stage, in its pixels. */
    over: at !== null && { marks, under: under === null ? null : inStage(under, at, at.source), fit: 1, size: at.stage, onMark: (id: string) => field?.open(id), onPoint: (id: string | null) => field?.point(id) },
  }
}

function samePlace(a: Placed, b: Placed): boolean {
  return (['x', 'y', 'width', 'height'] as const).every((key) => a.rect[key] === b.rect[key]) && (['width', 'height'] as const).every((key) => a.source[key] === b.source[key] && a.stage[key] === b.stage[key])
}

/** The moment a video stands at, seconds; `null` — it plays or goes to another one. */
function useStillMoment(video: HTMLVideoElement | null): number | null {
  const [still, setStill] = useState<number | null>(null)
  useEffect(() => {
    if (video === null) return setStill(null)
    const listening = new AbortController()
    const tell = () => setStill(video.readyState > 0 && video.paused && !video.seeking ? video.currentTime : null)
    for (const type of ['loadedmetadata', 'play', 'pause', 'ended', 'seeking', 'seeked', 'timeupdate']) video.addEventListener(type, tell, { signal: listening.signal })
    tell()
    return () => listening.abort()
  }, [video])
  return still
}

const px = (value: number) => String(Math.round(value))

/** A phone's remark: the area in three lines for the message field, where the person sees them and may cut them. */
export function mediaQuote({ kind, name, size, box, at }: MediaPlace, shot: string | undefined): string {
  const { quote } = t.session.chat.live.point
  const file = `${name}, ${px(size.width)}×${px(size.height)}`
  return [
    kind === 'video' ? quote.video(file, formatClock((at ?? 0) * 1000)) : quote.picture(file),
    quote.areaAt(`${px(box.width)}×${px(box.height)}`, `${px(box.x)},${px(box.y)}`),
    ...(shot === undefined ? [] : [quote.shot(shot)]),
  ].join('\n')
}
