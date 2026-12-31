import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { EvenKeelApp } from '../../web/src/desktop/bridge.js'
import { siteOf, stripOf } from './rules.js'

export type Language = 'en' | 'ru'

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface Settings {
  /** The hub's origin; `null` — the first start. */
  hub: string | null
  /** This app's id for its notifications (`EvenKeelApp.device`). */
  device: string
  bounds: Bounds | null
  maximized: boolean
  /** The page's language as it last was: the app's own texts follow it; `null` — the system's. */
  language: Language | null
  /** The page's colour as it last was: the window opens in it. */
  color: string | null
  /** The person was told that the closed window stays in the tray. */
  toldTray: boolean
  /** The version put off in the strip: not offered there again. */
  updateLater: string | null
  /** Where the person's downloads go; `null` — the system's Downloads. */
  downloadsFolder: string | null
  /** The person has answered where their downloads go, or chosen it in the settings. */
  downloadsAsked: boolean
  /** The window of a passkey a site opens by itself is held back in the app's tabs. */
  holdPasskeys: boolean
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function boundsFrom(value: unknown): Bounds | null {
  const { x, y, width, height } = (value ?? {}) as Partial<Bounds>
  return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height) ? { x, y, width, height } : null
}

function settingsFrom(value: unknown): Settings {
  const kept = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof Settings, unknown>>
  return {
    hub: typeof kept.hub === 'string' ? siteOf(kept.hub) : null,
    device: typeof kept.device === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(kept.device) ? kept.device : randomUUID(),
    bounds: boundsFrom(kept.bounds),
    maximized: kept.maximized === true,
    language: kept.language === 'en' || kept.language === 'ru' ? kept.language : null,
    color: typeof kept.color === 'string' ? (stripOf(kept.color)?.color ?? null) : null,
    toldTray: kept.toldTray === true,
    updateLater: typeof kept.updateLater === 'string' ? kept.updateLater : null,
    downloadsFolder: typeof kept.downloadsFolder === 'string' && kept.downloadsFolder !== '' ? kept.downloadsFolder : null,
    downloadsAsked: kept.downloadsAsked === true,
    holdPasskeys: kept.holdPasskeys === true,
  }
}

/** The app's own settings, a file of its `userData`; whatever cannot be read starts anew. */
export class SettingsFile {
  current: Settings

  constructor(private readonly path: string) {
    this.current = settingsFrom(readJson(path))
    this.save({})
  }

  save(change: Partial<Settings>): void {
    this.current = { ...this.current, ...change }
    writeJson(this.path, this.current)
  }
}

/** `null` — there is no such file, or it cannot be read. */
export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.new`, JSON.stringify(value, null, 2))
  renameSync(`${path}.new`, path)
}

/** The app as a device of the hub's "Browser and phone" channel; the id is `deviceIdOf` of src/notify/webpush/devices.ts. */
export function deviceOf(app: string): EvenKeelApp['device'] {
  const endpoint = `app:${app}`
  return { endpoint, id: createHash('sha256').update(endpoint).digest('base64url').slice(0, 22) }
}

const FIRST = { width: 1440, height: 900 }
/** How much of the strip has to be on a screen for a hand to take the window by it. */
const GRIP = 80

interface Size {
  width: number
  height: number
}

/** The place to save. At a fractional scale a window comes out a few pixels larger than asked: nobody resized it, so the asked size stays, or it would grow on every start. */
export function placeToKeep(now: Bounds, asked: Size, got: Size): Bounds {
  return now.width === got.width && now.height === got.height ? { ...now, width: asked.width, height: asked.height } : now
}

/** The saved place where a screen still has it, otherwise only the size: the system then picks the place. */
export function boundsOn(saved: Bounds | null, screens: readonly Bounds[]): Partial<Bounds> & { width: number; height: number } {
  if (saved === null) return FIRST
  const held = screens.some(({ x, y, width, height }) => saved.x + saved.width >= x + GRIP && saved.x <= x + width - GRIP && saved.y >= y && saved.y <= y + height - GRIP)
  return held ? saved : { width: saved.width, height: saved.height }
}
