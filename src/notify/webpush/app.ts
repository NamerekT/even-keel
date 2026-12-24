import { formatEvent } from '../../events.js'
import { deviceIdOf } from './devices.js'
import type { PushPayload } from './kind.js'

/** A device of the desktop app (BTN-2363): Electron has no push service, so its pushes go over the page's event stream. */
const APP_ENDPOINT = 'app:'
const TTL_MS = 24 * 3600_000
const MOST_KEPT = 50

/**
 * The push service of the desktop apps: hands a push to the app's open page and, as a browser's push service does,
 * keeps up to a day what came while the app was closed. In memory: a restart of the hub loses it.
 */
export class AppPushes {
  private readonly open = new Map<string, Set<(frame: string) => void>>()
  private readonly kept = new Map<string, { payload: PushPayload; at: number }[]>()

  constructor(
    /** Whether the device is still turned on in the channel. */
    private readonly known: (device: string) => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /** The event stream of the app's page opened; returns its closing. */
  join(app: string, write: (frame: string) => void): () => void {
    const device = deviceIdOf(APP_ENDPOINT + app)
    const writers = this.open.get(device) ?? new Set()
    writers.add(write)
    this.open.set(device, writers)
    const kept = this.kept.get(device) ?? []
    this.kept.delete(device)
    if (this.known(device)) for (const { payload, at } of kept) if (this.now() - at <= TTL_MS) write(formatEvent('appPush', payload))
    return () => {
      writers.delete(write)
      if (writers.size === 0 && this.open.get(device) === writers) this.open.delete(device)
    }
  }

  send(device: string, payload: PushPayload): void {
    const writers = this.open.get(device)
    if (writers !== undefined) {
      for (const write of writers) write(formatEvent('appPush', payload))
      return
    }
    const kept = this.kept.get(device) ?? []
    const others = payload.tag === null ? kept : kept.filter((each) => each.payload.tag !== payload.tag)
    // A replacement of one never shown: the app needs neither.
    const unseen = payload.silent && others.length < kept.length
    this.kept.set(device, unseen ? others : [...others, { payload, at: this.now() }].slice(-MOST_KEPT))
  }
}
