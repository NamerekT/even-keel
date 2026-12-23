/**
 * The night sky of unattended mode, drawn on a canvas behind the header (BTN-1883): three layers of stars that drift
 * and follow the pointer by their depth, a faint band of the galaxy, a moon in the header's free room and a meteor now
 * and then. Reduced motion draws one still frame; a hidden tab draws nothing, and under a modal window the sky stands.
 */

import { onWindowsChange, underWindow } from '../ui/windowStack.js'

export interface Star {
  x: number
  y: number
  /** Depth, 0.15 far … 1 near: the size, the brightness, the drift and the parallax grow with it. */
  z: number
  r: number
  a: number
  tint: string
  twinkle: boolean
  speed: number
  phase: number
  spikes: boolean
}

export interface Spot {
  x: number
  y: number
}

/** Below this free room between the navigation and the right blocks (a phone) the moon and the meteors stay away. */
export const MOON_ROOM = 90

const SEED = 20261129
const TINTS = ['255,255,255', '214,226,255', '190,208,255', '255,240,214', '255,214,190']
const DUST = '220,226,255'
const HAZE = '150,160,230'
const MOON_R = 8.5
const MOON_SIZE = 64
const MOON_GLIDE_MS = 120
const METEOR_MS = 900
const METEOR_FIRST_MS = 4000

/** A small seeded generator (mulberry32): the same sky after every resize. */
export function seeded(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mix = Math.imul(state ^ (state >>> 15), 1 | state)
    mix = (mix + Math.imul(mix ^ (mix >>> 7), 61 | mix)) ^ mix
    return ((mix ^ (mix >>> 14)) >>> 0) / 4294967296
  }
}

export function skyStars(width: number, height: number, random: () => number): Star[] {
  const area = width * height
  const layers = [
    { count: area / 420, from: 0.15, to: 0.4 },
    { count: area / 1900, from: 0.45, to: 0.8 },
    { count: Math.max(6, area / 11000), from: 0.85, to: 1 },
  ]
  const stars: Star[] = []
  for (const layer of layers) {
    for (let index = 0; index < layer.count; index++) {
      const z = layer.from + random() * (layer.to - layer.from)
      const roll = random()
      stars.push({
        x: random() * width,
        y: random() * height,
        z,
        r: 0.35 + z * z * 1.25,
        a: Math.min(1, 0.18 + z * 0.7 * (0.6 + random() * 0.4)),
        tint: TINTS[roll < 0.55 ? 0 : roll < 0.8 ? 1 : roll < 0.9 ? 2 : roll < 0.97 ? 3 : 4]!,
        twinkle: random() < (z > 0.8 ? 0.7 : 0.3),
        speed: 0.6 + random() * 2.4,
        phase: random() * Math.PI * 2,
        spikes: z > 0.93,
      })
    }
  }
  return stars
}

/** The moon's centre in the header's box, or `null` when the free room is too narrow for it. */
export function moonSpot({ navRight, asideLeft, height }: { navRight: number; asideLeft: number; height: number }): Spot | null {
  const room = asideLeft - navRight
  if (room <= MOON_ROOM) return null
  return { x: (navRight + asideLeft) / 2 + room * 0.18, y: height * 0.48 }
}

/** The shown moon one frame of `ms` closer to its spot: an easing that settles in about half a second when the header changes. */
export function moonGlide(shown: Spot, target: Spot, ms: number): Spot {
  const step = 1 - Math.exp(-Math.max(0, ms) / MOON_GLIDE_MS)
  const x = shown.x + (target.x - shown.x) * step
  const y = shown.y + (target.y - shown.y) * step
  return Math.hypot(target.x - x, target.y - y) < 0.2 ? target : { x, y }
}

/** Where a star stands `seconds` in: drifted left by its depth, wrapped around the strip, moved against the pointer. */
export function starPlace(star: Star, seconds: number, pointer: Spot, width: number): Spot {
  const drift = seconds * (0.6 + star.z * 5)
  let x = (star.x - drift - pointer.x * star.z * 10) % width
  if (x < 0) x += width
  return { x, y: star.y - pointer.y * star.z * 2.5 }
}

/** Starts the sky on `canvas` over `header`; `onMoon` gets the moon's spot whenever it moves or goes. Returns the stop. */
export function startSky(canvas: HTMLCanvasElement, header: HTMLElement, onMoon: (spot: Spot | null) => void): () => void {
  const context = canvas.getContext('2d')
  if (context === null) return () => {}
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const fine = matchMedia('(hover: hover) and (pointer: fine)')
  let width = 0
  let height = 0
  let stars: Star[] = []
  let band: HTMLCanvasElement | null = null
  let disk: HTMLCanvasElement | null = null
  let moon: Spot | null = null
  let shown: Spot | null = null
  let lastFrame = performance.now()
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  let meteor: { start: number; x: number; y: number; dx: number; dy: number } | null = null
  let nextMeteor = performance.now() + METEOR_FIRST_MS
  let frame = 0

  const measure = () => {
    const box = header.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    width = Math.round(box.width)
    height = Math.round(box.height)
    canvas.width = width * ratio
    canvas.height = height * ratio
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    const random = seeded(SEED)
    stars = skyStars(width, height, random)
    band = galaxyBand(width, height, ratio, random)
    disk = moonDisk(ratio)
    const words = [...header.querySelectorAll('.header__nav > *')].map((element) => element.getBoundingClientRect().right).filter((right) => right > 0)
    const aside = header.querySelector('.header__aside')?.getBoundingClientRect()
    const navRight = (words.length > 0 ? Math.max(...words) : width * 0.3) - box.left
    const asideLeft = (aside !== undefined && aside.width > 0 ? aside.left : box.right) - box.left
    moon = moonSpot({ navRight, asideLeft, height })
    onMoon(moon)
  }

  const draw = (now: number) => {
    const still = reduced.matches
    const seconds = still ? 0 : now / 1000
    if (still) {
      pointer.x = 0
      pointer.y = 0
    } else {
      pointer.x += (pointer.tx - pointer.x) * 0.04
      pointer.y += (pointer.ty - pointer.y) * 0.04
    }
    shown = still || moon === null || shown === null ? moon : moonGlide(shown, moon, now - lastFrame)
    lastFrame = now
    context.clearRect(0, 0, width, height)
    if (band !== null) context.drawImage(band, -pointer.x * 2, -pointer.y * 0.6, width, height)
    for (const star of stars) drawStar(context, star, starPlace(star, seconds, pointer, width), still ? 1 : twinkle(star, seconds))
    if (shown !== null && disk !== null) drawMoon(context, disk, { x: shown.x - pointer.x * 3, y: shown.y - pointer.y })
    if (!still && moon !== null) drawMeteor(now)
  }

  const drawMeteor = (now: number) => {
    if (meteor === null && now > nextMeteor) {
      meteor = { start: now, x: width * (0.25 + Math.random() * 0.5), y: -4, dx: -(220 + Math.random() * 160), dy: 70 + Math.random() * 30 }
      nextMeteor = now + 9000 + Math.random() * 14000
    }
    if (meteor === null) return
    const progress = (now - meteor.start) / METEOR_MS
    if (progress >= 1) {
      meteor = null
      return
    }
    const head = { x: meteor.x + meteor.dx * progress, y: meteor.y + meteor.dy * progress }
    const tail = { x: head.x - meteor.dx * 0.18, y: head.y - meteor.dy * 0.18 }
    const trail = context.createLinearGradient(head.x, head.y, tail.x, tail.y)
    trail.addColorStop(0, `rgba(255,255,255,${0.85 * Math.sin(progress * Math.PI)})`)
    trail.addColorStop(1, 'rgba(180,200,255,0)')
    context.strokeStyle = trail
    context.lineWidth = 1.1
    context.beginPath()
    context.moveTo(head.x, head.y)
    context.lineTo(tail.x, tail.y)
    context.stroke()
  }

  const tick = (now: number) => {
    frame = 0
    if (lost(band) || lost(disk)) measure()
    draw(now)
    schedule()
  }
  const schedule = () => {
    if (frame === 0 && !reduced.matches && !document.hidden && !underWindow(canvas)) frame = requestAnimationFrame(tick)
  }
  const redraw = () => {
    draw(performance.now())
    schedule()
  }
  const resize = () => {
    measure()
    redraw()
  }
  const show = () => {
    if (!document.hidden) resize()
  }
  const follow = (event: PointerEvent) => {
    if (!fine.matches) return
    pointer.tx = (event.clientX / innerWidth - 0.5) * 2
    pointer.ty = (event.clientY / innerHeight - 0.5) * 2
  }

  const observer = new ResizeObserver(resize)
  observer.observe(header)
  for (const part of header.querySelectorAll('.header__nav, .header__aside')) observer.observe(part)
  addEventListener('pointermove', follow)
  document.addEventListener('visibilitychange', show)
  canvas.addEventListener('contextrestored', resize)
  reduced.addEventListener('change', redraw)
  const unheard = onWindowsChange(schedule)
  resize()

  return () => {
    unheard()
    observer.disconnect()
    removeEventListener('pointermove', follow)
    document.removeEventListener('visibilitychange', show)
    canvas.removeEventListener('contextrestored', resize)
    reduced.removeEventListener('change', redraw)
    cancelAnimationFrame(frame)
  }
}

/** Whether the browser took away a prepared canvas's backing store: Chrome on Android does it to a tab in the background (BTN-1926). Firefox has no `isContextLost`. */
function lost(part: HTMLCanvasElement | null): boolean {
  const context = part?.getContext('2d') as (CanvasRenderingContext2D & { isContextLost?: () => boolean }) | null | undefined
  return context?.isContextLost?.() === true
}

function twinkle(star: Star, seconds: number): number {
  if (!star.twinkle) return 1
  const wave = 0.5 + 0.5 * Math.sin(seconds * star.speed + star.phase)
  return 0.35 + 0.65 * wave * wave
}

function drawStar(context: CanvasRenderingContext2D, star: Star, { x, y }: Spot, shine: number) {
  const alpha = star.a * shine
  if (star.z > 0.8) {
    const halo = context.createRadialGradient(x, y, 0, x, y, star.r * 5)
    halo.addColorStop(0, `rgba(${star.tint},${alpha * 0.45})`)
    halo.addColorStop(1, `rgba(${star.tint},0)`)
    context.fillStyle = halo
    context.fillRect(x - star.r * 5, y - star.r * 5, star.r * 10, star.r * 10)
  }
  if (star.spikes) {
    const length = star.r * 6 * (0.6 + alpha * 0.6)
    context.strokeStyle = `rgba(${star.tint},${alpha * 0.5})`
    context.lineWidth = 0.6
    context.beginPath()
    context.moveTo(x - length, y)
    context.lineTo(x + length, y)
    context.moveTo(x, y - length)
    context.lineTo(x, y + length)
    context.stroke()
  }
  context.fillStyle = `rgba(${star.tint},${alpha})`
  context.beginPath()
  context.arc(x, y, star.r, 0, Math.PI * 2)
  context.fill()
}

/** The galaxy's band: dense, dim dust along a gentle curve, drawn once per size. */
function galaxyBand(width: number, height: number, ratio: number, random: () => number): HTMLCanvasElement | null {
  const band = document.createElement('canvas')
  band.width = width * ratio
  band.height = height * ratio
  const context = band.getContext('2d')
  if (context === null) return null
  context.scale(ratio, ratio)
  const along = (u: number) => ({ x: u * width, y: height * (0.95 - 0.9 * Math.sin(u * Math.PI * 0.55)) })
  for (let index = 0; index < 60; index++) {
    const point = along(0.05 + (index / 60) * 0.55)
    const haze = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, height * 0.9)
    haze.addColorStop(0, `rgba(${HAZE},0.022)`)
    haze.addColorStop(1, `rgba(${HAZE},0)`)
    context.fillStyle = haze
    context.fillRect(point.x - height, point.y - height, height * 2, height * 2)
  }
  for (let index = 0; index < width * 0.9; index++) {
    const point = along(0.03 + random() * 0.6)
    const spread = (random() - 0.5) * height * 0.9 * (random() + 0.3)
    context.fillStyle = `rgba(${DUST},${0.05 + random() * 0.22})`
    context.fillRect(point.x + spread * 0.4, point.y + spread, 0.6, 0.6)
  }
  return band
}

/** The crescent: a lit disk with a second disk cut out of it. */
function moonDisk(ratio: number): HTMLCanvasElement | null {
  const disk = document.createElement('canvas')
  disk.width = disk.height = MOON_SIZE * ratio
  const context = disk.getContext('2d')
  if (context === null) return null
  context.scale(ratio, ratio)
  const centre = MOON_SIZE / 2
  const fill = context.createRadialGradient(centre - MOON_R * 0.5, centre - MOON_R * 0.4, MOON_R * 0.1, centre, centre, MOON_R)
  fill.addColorStop(0, '#fffaf0')
  fill.addColorStop(1, '#e8dcc0')
  context.fillStyle = fill
  context.beginPath()
  context.arc(centre, centre, MOON_R, 0, Math.PI * 2)
  context.fill()
  context.globalCompositeOperation = 'destination-out'
  context.beginPath()
  context.arc(centre + MOON_R * 0.62, centre - MOON_R * 0.28, MOON_R * 0.92, 0, Math.PI * 2)
  context.fill()
  return disk
}

/** The moon with its halo and the ashen light of its dark side. */
function drawMoon(context: CanvasRenderingContext2D, disk: HTMLCanvasElement, { x, y }: Spot) {
  const halo = context.createRadialGradient(x, y, 0, x, y, MOON_R * 3.4)
  halo.addColorStop(0, 'rgba(255,236,200,0.18)')
  halo.addColorStop(1, 'rgba(255,236,200,0)')
  context.fillStyle = halo
  context.fillRect(x - MOON_R * 4, y - MOON_R * 4, MOON_R * 8, MOON_R * 8)
  context.fillStyle = 'rgba(200,210,255,0.07)'
  context.beginPath()
  context.arc(x, y, MOON_R, 0, Math.PI * 2)
  context.fill()
  context.save()
  context.shadowColor = 'rgba(255,228,180,0.75)'
  context.shadowBlur = 10
  context.drawImage(disk, x - MOON_SIZE / 2, y - MOON_SIZE / 2, MOON_SIZE, MOON_SIZE)
  context.restore()
}
