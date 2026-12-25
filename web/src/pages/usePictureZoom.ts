import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { fitted, limits, panBy, rectOf, transformOf, zoomTo, type Frame, type Point, type Size, type View } from './pictureZoom.js'

interface Options {
  /** False while a video is on view: it has its own controls. */
  picture: boolean
  /** A swipe over a whole picture: 1 to the next one, -1 to the one before. */
  onTurn: (step: 1 | -1) => void
  /** A press on the empty place around a whole picture. */
  onClose: () => void
}

interface Press extends Point {
  touch: boolean
  /** It began beside the picture, not on it. */
  empty: boolean
}

const SWIPE = 60
/** How far a press may stray before it is a drag: a finger rolls, a mouse does not. */
const STRAY = { touch: 10, mouse: 4 }
const DOUBLE_TAP = { ms: 320, px: 40 }
const KEY_ZOOM = 1.5
const KEY_PAN = 120
/** A wheel's line in pixels, for Firefox with a mouse. */
const WHEEL_LINE = 33

const ZOOM_KEYS: Record<string, number> = { '+': KEY_ZOOM, '=': KEY_ZOOM, '-': 1 / KEY_ZOOM }
const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

const spread = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** The size of the file itself. */
const ownSize = (media: HTMLImageElement | HTMLVideoElement): Size =>
  media instanceof HTMLVideoElement ? { width: media.videoWidth, height: media.videoHeight } : { width: media.naturalWidth, height: media.naturalHeight }

/**
 * The zoom of the viewer and of a picture's tab, as in a photo viewer (EKR-213): a click or a double tap zooms into a place and back, the wheel and
 * a pinch zoom around the pointer, a drag moves the zoomed picture. The zoom belongs to the viewer, not to an address or
 * a place in the list, so both may turn under a zoomed picture; whoever shows another picture calls `reset`.
 */
export function usePictureZoom(dialog: RefObject<HTMLElement | null>, stage: RefObject<HTMLElement | null>, options: Options) {
  const { picture, onTurn, onClose } = options
  const view = useRef<View | null>(null)
  const [shown, setShown] = useState<{ transform: string | undefined; glide: boolean }>({ transform: undefined, glide: false })

  const fingers = useRef(new Map<number, Point>())
  const press = useRef<Press | null>(null)
  /** What the press has become: anything but a click leaves the click after it unheard. */
  const dragged = useRef(false)
  const pinched = useRef(false)
  const tap = useRef<(Point & { time: number }) | null>(null)
  const restored = useRef(-Infinity)

  /** Null until the picture or the video has loaded, and for a broken one. */
  const frame = useCallback((): Frame | null => {
    const box = stage.current
    const media = box?.querySelector<HTMLImageElement | HTMLVideoElement>('.viewer__media')
    if (!box || !media) return null
    const source = ownSize(media)
    if (!(source.width > 0) || !(source.height > 0)) return null
    const css = getComputedStyle(box)
    const side = (value: string) => parseFloat(value) || 0
    // Not `clientHeight`: it is rounded, and the zoom multiplies the lost half of a pixel.
    const { width, height } = box.getBoundingClientRect()
    return {
      area: { width, height },
      inset: { top: side(css.paddingTop), right: side(css.paddingRight), bottom: side(css.paddingBottom), left: side(css.paddingLeft) },
      source,
    }
  }, [stage])

  /** Where the picture stands in the stage, or will once its glide ends, with the sizes of the file and of the stage. */
  const placed = useCallback(() => {
    const at = frame()
    return at === null ? null : { rect: rectOf(view.current ?? fitted(at), at), source: at.source, stage: at.area }
  }, [frame])

  const put = useCallback((next: View | null, at: Frame | null, glide: boolean) => {
    view.current = next !== null && next.scale > 1.001 ? next : null
    setShown({ transform: view.current && at ? transformOf(view.current, at) : undefined, glide })
  }, [])

  const reset = useCallback(
    (glide = false) => {
      tap.current = null
      put(null, null, glide)
    },
    [put],
  )

  const zoom = useCallback(
    (by: number, point?: Point, glide = false) => {
      const at = frame()
      if (at === null) return
      const from = view.current ?? fitted(at)
      put(zoomTo(from, from.scale * by, point ?? { x: at.area.width / 2, y: at.area.height / 2 }, at), at, glide)
    },
    [frame, put],
  )

  const pan = (dx: number, dy: number, glide = false) => {
    const at = frame()
    if (at !== null && view.current !== null) put(panBy(view.current, dx, dy, at), at, glide)
  }

  const toggle = (point?: Point) => {
    const at = frame()
    if (view.current !== null) reset(true)
    else if (at !== null) zoom(limits(at, window.devicePixelRatio || 1).step, point, true)
  }

  /** Puts the zoomed picture back inside its edges: the window or the file under it has changed. */
  const settle = useCallback(() => {
    const at = frame()
    if (at !== null && view.current !== null) put(zoomTo(view.current, view.current.scale, { x: 0, y: 0 }, at), at, false)
  }, [frame, put])

  const inStage = useCallback(
    (event: { clientX: number; clientY: number }): Point => {
      const box = stage.current!.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    },
    [stage],
  )

  useEffect(() => {
    if (stage.current === null) return
    const observer = new ResizeObserver(settle)
    observer.observe(stage.current)
    return () => observer.disconnect()
    // `picture`: a tab has no stage while its file is gone.
  }, [stage, settle, picture])

  // Not React's `onWheel`, which is passive: the page under the viewer would scroll, and a touchpad's pinch zoom it.
  useEffect(() => {
    const box = dialog.current
    if (box === null) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      // The number of a remark lies over the picture, beside the stage.
      if (!picture || !(event.target instanceof Element) || !(stage.current?.contains(event.target) === true || event.target.closest('.live-mark') !== null)) return
      const pixels = event.deltaY * (event.deltaMode === 1 ? WHEEL_LINE : 1)
      // A touchpad's pinch comes as a wheel with Ctrl, in much smaller steps.
      zoom(Math.exp(-Math.min(Math.max(pixels, -120), 120) * (event.ctrlKey ? 0.01 : 0.002)), inStage(event))
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [dialog, stage, picture, zoom, inStage])

  const pinch = () => {
    const [a, b] = [...fingers.current.values()] as [Point, Point]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: spread(a, b) }
  }

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    if (fingers.current.size === 0) {
      press.current = { x: event.clientX, y: event.clientY, touch: event.pointerType === 'touch', empty: event.target === event.currentTarget }
      dragged.current = pinched.current = false
    } else pinched.current = true
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const last = fingers.current.get(event.pointerId)
    const start = press.current
    if (last === undefined || start === null) return
    const here = { x: event.clientX, y: event.clientY }
    if (fingers.current.size > 1) {
      const before = pinch()
      fingers.current.set(event.pointerId, here)
      if (fingers.current.size > 2) return
      const after = pinch()
      zoom(after.span / Math.max(before.span, 1), inStage({ clientX: before.x, clientY: before.y }))
      pan(after.x - before.x, after.y - before.y)
      return
    }
    if (!dragged.current && !pinched.current && spread(here, start) < (start.touch ? STRAY.touch : STRAY.mouse)) return
    // The way to the threshold is not lost: the first move covers it.
    fingers.current.set(event.pointerId, here)
    dragged.current = true
    pan(here.x - last.x, here.y - last.y)
  }

  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    const start = press.current
    if (!fingers.current.delete(event.pointerId) || fingers.current.size > 0 || start === null) return
    if (event.type !== 'pointerup' || pinched.current) return
    if (dragged.current) {
      const dx = event.clientX - start.x
      if (view.current === null && Math.abs(dx) >= SWIPE && Math.abs(dx) > 1.5 * Math.abs(event.clientY - start.y)) onTurn(dx < 0 ? 1 : -1)
      return
    }
    if (!start.touch || start.empty) return
    // Counted here and not by clicks: a browser drops the click of a tap that stops a fling.
    const at = { ...inStage(event), time: event.timeStamp }
    const again = tap.current !== null && at.time - tap.current.time < DOUBLE_TAP.ms && spread(at, tap.current) < DOUBLE_TAP.px
    tap.current = again ? null : at
    if (again) toggle(at)
  }

  // A captured pointer's click lands on the stage whatever was pressed, so the press says what it was.
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const start = press.current
    if (start === null || dragged.current || pinched.current) return
    if (!start.empty) {
      if (!start.touch) toggle(inStage(event))
    } else if (view.current !== null) {
      reset(true)
      restored.current = event.timeStamp
    } else if (!start.touch || event.timeStamp - restored.current > DOUBLE_TAP.ms) onClose()
  }

  /** True for a key the zoom took; the arrows are its own only over a zoomed picture. */
  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (!picture || event.altKey || event.ctrlKey || event.metaKey) return false
    const by = ZOOM_KEYS[event.key]
    const move = PAN_KEYS[event.key]
    if (by !== undefined) zoom(by, undefined, true)
    else if (event.key === '0') reset(true)
    else if (move !== undefined && view.current !== null) pan(move[0] * KEY_PAN, move[1] * KEY_PAN, true)
    else return false
    event.preventDefault()
    return true
  }

  return {
    zoomed: shown.transform !== undefined,
    transform: shown.transform,
    glide: shown.glide,
    toggle,
    reset,
    settle,
    placed,
    onKeyDown,
    /** For the stage of a picture. */
    hands: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onClick,
      // Keeps the focus in the viewer, whose keys would go to the page otherwise, and starts no selection.
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
    },
  }
}
