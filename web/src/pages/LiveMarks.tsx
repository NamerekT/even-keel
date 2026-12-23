import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type { Box } from '../../../src/browser/place.js'
import { t } from '../i18n/index.js'
import type { PointMode } from './useLivePlaces.js'

/** A frame with a smaller side is a slip of the press, px of the screen. */
const LEAST_FRAME = 4
/** Half of a mark's circle: it stands on the corner of its place, never past the picture's edge. */
const HALF_MARK = 12

/** A mark that is in view, in the page's CSS pixels. */
export interface ShownMark {
  id: string
  n: number
  words: string
  box: Box
  /** Written about or pointed at now. */
  active: boolean
}

interface Props {
  marks: readonly ShownMark[]
  /** Lit up: the element under the pointer, or the frame being drawn. */
  under: Box | null
  /** Screen pixels in one of the page. */
  fit: number
  /** The picture on the screen. */
  size: { width: number; height: number }
  onMark: (id: string) => void
  onPoint: (id: string | null) => void
}

/** The numbered marks over the page's picture (BTN-2222): only their circles take a press, the page under the frames takes its own. */
export function LiveMarks({ marks, under, fit, size, onMark, onPoint }: Props) {
  const frame = ({ x, y, width, height }: Box): CSSProperties => ({ left: x * fit, top: y * fit, width: width * fit, height: height * fit })
  const held = (at: number, whole: number) => Math.max(HALF_MARK, Math.min(at * fit, whole - HALF_MARK))
  return (
    <div className="live-marks">
      {under !== null && <span className="live-marks__under" style={frame(under)} />}
      {marks.map(({ id, box, active }) => (
        <span key={id} className="live-marks__frame" data-active={active || undefined} style={frame(box)} />
      ))}
      {marks.map(({ id, n, words, box, active }) => (
        <button
          key={id}
          type="button"
          className="live-mark"
          data-active={active || undefined}
          aria-label={t.session.chat.live.point.mark(n, words)}
          style={{ left: held(box.x + box.width, size.width), top: held(box.y, size.height) }}
          onPointerEnter={() => onPoint(id)}
          onPointerLeave={() => onPoint(null)}
          onFocus={() => onPoint(id)}
          onBlur={() => onPoint(null)}
          onClick={() => onMark(id)}
        >
          {n}
        </button>
      ))}
    </div>
  )
}

interface PointingOptions {
  mode: PointMode | null
  /** The point of the page under the pointer. */
  pointOf: (event: { clientX: number; clientY: number }) => { x: number; y: number }
  fit: number
  onLook: (at: { x: number; y: number } | null) => void
  onPick: (at: { x: number; y: number }, area?: { width: number; height: number }) => void
}

/** The pointer over the picture while a mode is on: nothing of it reaches the page. */
export function usePointing({ mode, pointOf, fit, onLook, onPick }: PointingOptions) {
  const pressed = useRef<{ pointer: number; x: number; y: number } | null>(null)
  const looked = useRef(false)
  const [area, setArea] = useState<Box | null>(null)
  const look = (at: { x: number; y: number } | null) => {
    if (at === null && !looked.current) return
    looked.current = at !== null
    onLook(at)
  }
  const drop = () => {
    pressed.current = null
    setArea(null)
  }
  const latest = useRef({ look, drop })
  latest.current = { look, drop }
  useEffect(() => {
    if (mode === null) return
    return () => {
      latest.current.look(null)
      latest.current.drop()
    }
  }, [mode])

  const drawn = (event: PointerEvent): Box => {
    const [from, to] = [pressed.current!, pointOf(event)]
    return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }
  }
  const holds = (event: PointerEvent) => pressed.current?.pointer === event.pointerId
  return {
    area,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLCanvasElement>) => {
        if (event.button !== 0 || pressed.current !== null) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const at = pointOf(event)
        pressed.current = { pointer: event.pointerId, ...at }
        if (mode === 'element') look(at)
      },
      onPointerMove: (event: PointerEvent<HTMLCanvasElement>) => {
        if (mode === 'element') look(pointOf(event))
        else if (holds(event)) setArea(drawn(event))
      },
      onPointerUp: (event: PointerEvent<HTMLCanvasElement>) => {
        if (!holds(event)) return
        const box = drawn(event)
        drop()
        if (mode === 'element') {
          look(null)
          onPick(pointOf(event))
        } else if (Math.min(box.width, box.height) * fit >= LEAST_FRAME) onPick({ x: box.x, y: box.y }, { width: box.width, height: box.height })
      },
      onPointerCancel: () => {
        look(null)
        drop()
      },
      onPointerLeave: () => look(null),
    },
  }
}
