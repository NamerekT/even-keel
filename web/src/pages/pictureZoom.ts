// The geometry of the viewer's zoom (EKR-213): no DOM here, the hands and the keys are in `usePictureZoom`.

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** The room a picture has: the whole stage for a zoomed one, the stage less `inset` for one shown whole. */
export interface Frame {
  area: Size
  inset: { top: number; right: number; bottom: number; left: number }
  /** The file's own size. */
  source: Size
}

/** The picture's scale against its whole size and its top left corner in the stage. */
export interface View {
  scale: number
  left: number
  top: number
}

/** The least limit of the zoom, for a file hardly larger than it is shown. */
const LEAST_LIMIT = 2.5
const LEAST_STEP = 2

/** The size the picture takes whole: never over its own, as the style sheet's `max-width` and `max-height` give it. */
function wholeSize({ area, inset, source }: Frame): Size {
  const width = area.width - inset.left - inset.right
  const height = area.height - inset.top - inset.bottom
  const by = Math.min(1, width / source.width, height / source.height)
  return { width: source.width * by, height: source.height * by }
}

/**
 * One side's place. A side inside the insets is centred between them; past them it takes their room evenly, so nothing
 * jumps as the zoom starts; one longer than the stage keeps it covered.
 */
function settle(at: number, room: number, before: number, after: number, length: number): number {
  const inner = room - before - after
  if (length <= inner) return before + (inner - length) / 2
  if (length < room) return (before * (room - length)) / (before + after)
  return Math.min(0, Math.max(room - length, at))
}

function placed(scale: number, left: number, top: number, frame: Frame): View {
  const { area, inset } = frame
  const whole = wholeSize(frame)
  return {
    scale,
    left: settle(left, area.width, inset.left, inset.right, whole.width * scale),
    top: settle(top, area.height, inset.top, inset.bottom, whole.height * scale),
  }
}

/** The picture whole. */
export const fitted = (frame: Frame): View => placed(1, 0, 0, frame)

/** Scales the picture around a point of the stage, which keeps what is under it. */
export function zoomTo(view: View, scale: number, point: Point, frame: Frame): View {
  const to = Math.min(Math.max(scale, 1), limits(frame, 1).most)
  const by = to / view.scale
  return placed(to, point.x - (point.x - view.left) * by, point.y - (point.y - view.top) * by, frame)
}

export const panBy = (view: View, dx: number, dy: number, frame: Frame): View => placed(view.scale, view.left + dx, view.top + dy, frame)

/**
 * How far one press zooms and where the zoom ends. A press shows a pixel of the file by a pixel of the screen, `density`
 * of them in a CSS one: a phone's double tap on a camera's photo stops well before the limit, the file's own size.
 */
export function limits(frame: Frame, density: number): { step: number; most: number } {
  const own = frame.source.width / wholeSize(frame).width
  const most = Math.max(own, LEAST_LIMIT)
  return { step: Math.min(Math.max(own / density, LEAST_STEP), most), most }
}

/** The view as the picture's `transform` with its origin at the top left corner. */
export function transformOf(view: View, frame: Frame): string {
  const whole = fitted(frame)
  return `translate(${view.left - whole.left}px, ${view.top - whole.top}px) scale(${view.scale})`
}

/** The part of the stage the picture takes, which may reach past its edges. */
export function rectOf({ scale, left, top }: View, frame: Frame): Point & Size {
  const { width, height } = wholeSize(frame)
  return { x: left, y: top, width: width * scale, height: height * scale }
}
