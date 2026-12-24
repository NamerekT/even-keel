/** The copy of a feed's tile that goes along with the pointer (BTN-2387). */
import { motionMs, stillMotion } from '../ui/landing.js'
import type { Point } from './tileDrop.js'

/** From the pointer to the copy, px: what it would cover stays in sight. */
const OFF = { x: 12, y: 14 }
const EDGE = 8
const TILT = 'rotate(-2deg)'
/** `--motion-appear` when the page's cannot be read, ms. */
const GLIDE_MS = 200

export interface Ghost {
  move(point: Point): void
  /** Back to its tile, or gone at once: the tile left the page, or the person wants no motion. */
  home(): void
  /** The copy goes, the tile stays faded. */
  hide(): void
  remove(): void
}

/** Lifts `tile` over `room`; the tile itself stays, faded (`data-lifted`), till `home` or `remove`. */
export function liftGhost(tile: HTMLElement, room: HTMLElement): Ghost {
  const copy = copyOf(tile)
  room.append(copy)
  tile.dataset.lifted = ''
  // A box around may hold a fixed place of its own, so the copy's zero is measured.
  const zero = copy.getBoundingClientRect()
  const { width } = zero
  const at = (x: number, y: number) => `translate(${x - zero.left}px, ${y - zero.top}px)`
  let here = ''
  const remove = () => {
    copy.remove()
    delete tile.dataset.lifted
  }
  return {
    move({ x, y }) {
      here = `${at(Math.min(x + OFF.x, window.innerWidth - width - EDGE), y + OFF.y)} ${TILT}`
      copy.style.transform = here
    },
    home() {
      const box = tile.getBoundingClientRect()
      const way = stillMotion() || !tile.isConnected ? undefined : copy.animate?.([{ transform: here }, { transform: `${at(box.left, box.top)} rotate(0deg)`, opacity: 0.35 }], {
        duration: motionMs(copy, '--motion-appear', GLIDE_MS),
        easing: 'ease-out',
        fill: 'forwards',
      })
      if (way === undefined) return remove()
      way.finished.then(remove, remove)
    },
    hide: () => copy.remove(),
    remove,
  }
}

function copyOf(tile: HTMLElement): HTMLElement {
  const copy = tile.cloneNode(true) as HTMLElement
  const box = tile.getBoundingClientRect()
  const frames = tile.querySelectorAll<HTMLElement>('.thumb')
  copy.querySelectorAll<HTMLElement>('.thumb').forEach((each, index) => {
    const { width, height } = frames[index]!.getBoundingClientRect()
    Object.assign(each.style, { width: `${width}px`, height: `${height}px`, position: 'relative' })
  })
  const videos = tile.querySelectorAll('video')
  copy.querySelectorAll('video').forEach((each, index) => each.replaceWith(stillOf(videos[index]!)))
  for (const next of copy.querySelectorAll('.thumb__next')) next.remove()
  for (const image of copy.querySelectorAll('img')) Object.assign(image, { loading: 'eager', decoding: 'sync' })
  for (const each of [copy, ...copy.querySelectorAll('[id]')]) each.removeAttribute('id')
  copy.classList.add('tile-ghost')
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  // Over the tile's own rules, whichever stylesheet comes later.
  Object.assign(copy.style, { position: 'fixed', top: '0', left: '0', margin: '0', width: `${box.width}px`, height: `${box.height}px` })
  return copy
}

/** The frame a video shows: a copy of the video itself would load anew and stand empty meanwhile. */
function stillOf(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.className = video.className
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', objectFit: 'cover' })
  canvas.getContext?.('2d')?.drawImage(video, 0, 0)
  return canvas
}
