import { OWN_KEYS, type KeyedParts } from './patch.js'

export type Subscriber = (frame: string) => void

export const SOON_WINDOW_MS = 200

export function formatEvent(event: string, data: unknown): string {
  return frameOf(event, JSON.stringify(data))
}

const frameOf = (event: string, json: string) => `event: ${event}\ndata: ${json}\n\n`

interface Entries {
  /** A dictionary by its own keys, not an array of entries naming themselves. */
  own: boolean
  order: string[]
  json: Map<string, string>
}

interface Watcher {
  watch: (data: unknown) => void
  windowMs: number
  /** When it was last handed data. */
  at: number
  /** `call` — the number of the event's latest `broadcastSoon` the watcher waits for. */
  pending: { produce: () => unknown; call: number } | null
  /** The data a build made last while the watcher waits — a page's or another watcher's — and the call it is of. */
  built: { data: unknown; call: number } | null
}

/** The JSON of each part last sent, a keyed part's by its entries. */
interface Sent {
  parts: Map<string, string>
  keyed: Map<string, Entries>
}

export class EventHub {
  private readonly subscribers = new Set<Subscriber>()
  private readonly ends = new Map<Subscriber, () => void>()
  /** The device token a page's stream came with: revoking it closes the stream (BTN-1619). */
  private readonly tags = new Map<Subscriber, string>()
  private readonly last = new Map<string, string>()
  private readonly sent = new Map<string, Sent>()
  private readonly soon = new Map<string, { produce: () => unknown; timer?: NodeJS.Timeout }>()
  private readonly builtAt = new Map<string, number>()
  private readonly watchers = new Map<string, Watcher[]>()
  /** How many times `broadcastSoon` ran per event: a build of the latest producer serves every call up to it. */
  private readonly calls = new Map<string, number>()
  /** The latest call of `settleNow` per event whose build no page was told of yet. */
  private readonly awaited = new Map<string, number>()
  /** The events held until `release`, and whether a change of each waits for it. */
  private readonly held = new Map<string, boolean>()

  /** `parted` — the events whose object data goes in parts after the first frame, with their keyed parts. */
  constructor(private readonly parted: Record<string, KeyedParts> = {}) {}

  get size(): number {
    return this.subscribers.size
  }

  /** `end` closes the subscriber's stream when the hub lets every page go. */
  subscribe(subscriber: Subscriber, end?: () => void, tag?: string): () => void {
    this.subscribers.add(subscriber)
    if (end !== undefined) this.ends.set(subscriber, end)
    if (tag !== undefined) this.tags.set(subscriber, tag)
    return () => this.drop(subscriber)
  }

  /** Another open stream of a page, a watched tab (BTN-2208): it gets no events and closes with the ones that do. */
  alongside(end: () => void, tag?: string): () => void {
    const key: Subscriber = () => {}
    this.ends.set(key, end)
    if (tag !== undefined) this.tags.set(key, tag)
    return () => this.drop(key)
  }

  /** Closes every stream: the pages connect again and meet the guard as it is now (a new token). */
  closeAll(): void {
    const ends = [...this.ends.values()]
    this.subscribers.clear()
    this.ends.clear()
    this.tags.clear()
    for (const end of ends) end()
  }

  /** Closes the streams of these tags: the devices just signed out meet the guard again. */
  closeTagged(tags: readonly string[]): void {
    const wanted = new Set(tags)
    const gone = [...this.tags].filter(([, tag]) => wanted.has(tag)).map(([subscriber]) => subscriber)
    const ends = gone.flatMap((subscriber) => this.ends.get(subscriber) ?? [])
    for (const subscriber of gone) this.drop(subscriber)
    for (const end of ends) end()
  }

  private drop(subscriber: Subscriber): void {
    this.subscribers.delete(subscriber)
    this.ends.delete(subscriber)
    this.tags.delete(subscriber)
  }

  /**
   * Subscribes a page with the data it starts from, sent whole. The pages already there get the same data as a patch
   * first, so that every page's base is what the hub last sent.
   */
  join(event: string, data: unknown, subscriber: Subscriber, end?: () => void, tag?: string): () => void {
    this.broadcast(event, data)
    subscriber(formatEvent(event, data))
    return this.subscribe(subscriber, end, tag)
  }

  broadcast(event: string, data: unknown): void {
    const keyed = this.parted[event]
    if (keyed !== undefined && typeof data === 'object' && data !== null && !Array.isArray(data)) {
      this.broadcastParts(event, data, keyed)
      return
    }
    const frame = formatEvent(event, data)
    if (this.last.get(event) === frame) return
    this.last.set(event, frame)
    this.send(frame)
  }

  private broadcastParts(event: string, data: object, keyed: KeyedParts): void {
    const now: Sent = { parts: new Map(), keyed: new Map() }
    for (const [name, value] of Object.entries(data)) {
      if (value === undefined) continue
      const entries = keyed[name] === undefined ? null : entriesOf(value, keyed[name])
      if (entries === null) now.parts.set(name, JSON.stringify(value))
      else now.keyed.set(name, entries)
    }
    const before = this.sent.get(event)
    this.sent.set(event, now)
    if (before === undefined) {
      this.send(formatEvent(event, data))
      return
    }
    const parts = [...now.parts].filter(([name, json]) => before.parts.get(name) !== json).map(([name, json]) => `${JSON.stringify(name)}:${json}`)
    const gone = [...before.parts.keys(), ...before.keyed.keys()].filter((name) => !now.parts.has(name) && !now.keyed.has(name))
    const changes = { keyed: [] as string[], byKey: [] as string[] }
    for (const [name, entries] of now.keyed) {
      const last = before.keyed.get(name)
      const was = last?.own === entries.own ? last : undefined
      const sameOrder = was !== undefined && was.order.length === entries.order.length && was.order.every((id, index) => entries.order[index] === id)
      const ids = entries.order.filter((id) => was?.json.get(id) !== entries.json.get(id))
      if (sameOrder && ids.length === 0) continue
      const order = sameOrder ? '' : `"order":${JSON.stringify(entries.order)},`
      if (entries.own) {
        const changed = ids.map((id) => `${JSON.stringify(id)}:${entries.json.get(id)!}`)
        changes.byKey.push(`${JSON.stringify(name)}:{${order}"changed":{${changed.join(',')}}}`)
      } else {
        const changed = ids.map((id) => entries.json.get(id)!)
        changes.keyed.push(`${JSON.stringify(name)}:{"by":${JSON.stringify(keyed[name])},${order}"changed":[${changed.join(',')}]}`)
      }
    }
    const fields = [
      ...(parts.length > 0 ? [`"parts":{${parts.join(',')}}`] : []),
      ...(gone.length > 0 ? [`"gone":${JSON.stringify(gone)}`] : []),
      ...(changes.keyed.length > 0 ? [`"keyed":{${changes.keyed.join(',')}}`] : []),
      ...(changes.byKey.length > 0 ? [`"byKey":{${changes.byKey.join(',')}}`] : []),
    ]
    if (fields.length > 0) this.send(frameOf(`${event}Patch`, `{${fields.join(',')}}`))
  }

  private send(frame: string): void {
    for (const subscriber of this.subscribers) subscriber(frame)
  }

  /**
   * `broadcast` of data that is costly to build, such as the whole state (BTN-691): `produce` runs at most once per
   * `SOON_WINDOW_MS` per event. A call within the window waits for its end, and the calls that pile up meanwhile run
   * only the last producer once. With no page listening nothing is built.
   */
  broadcastSoon(event: string, produce: () => unknown): void {
    if (this.keptBack(event)) return
    this.calls.set(event, (this.calls.get(event) ?? 0) + 1)
    this.watchSoon(event, produce)
    const pending = this.soon.get(event)
    if (pending !== undefined) {
      pending.produce = produce
      return
    }
    const wait = (this.builtAt.get(event) ?? -Infinity) + SOON_WINDOW_MS - Date.now()
    if (wait <= 0) {
      this.build(event, produce)
      return
    }
    const slot: { produce: () => unknown; timer?: NodeJS.Timeout } = { produce }
    this.soon.set(event, slot)
    slot.timer = setTimeout(() => {
      this.soon.delete(event)
      this.build(event, slot.produce)
    }, wait)
    slot.timer.unref?.()
  }

  /**
   * `broadcastSoon` that builds at once even inside the window, for the state after a page's command (BTN-2068): the
   * person waits for it. Its build serves the window's pending call, and the window restarts from it.
   */
  broadcastNow(event: string, produce: () => unknown): void {
    if (this.keptBack(event)) return
    this.calls.set(event, (this.calls.get(event) ?? 0) + 1)
    this.buildNow(event, produce)
  }

  private buildNow(event: string, produce: () => unknown): void {
    this.watchSoon(event, produce)
    const pending = this.soon.get(event)
    if (pending !== undefined) {
      clearTimeout(pending.timer)
      this.soon.delete(event)
    }
    this.build(event, produce)
  }

  private build(event: string, produce: () => unknown): void {
    if (this.subscribers.size === 0) {
      // The next page gets the state at connection, so the old frame must not hide data equal to it.
      this.last.delete(event)
      this.sent.delete(event)
      return
    }
    this.builtAt.set(event, Date.now())
    const data = produce()
    this.keepBuilt(event, data)
    this.broadcast(event, data)
    const call = this.calls.get(event) ?? 0
    const awaited = this.awaited.get(event)
    if (awaited !== undefined && call >= awaited) {
      this.awaited.delete(event)
      this.send(formatEvent(`${event}Built`, { call }))
    }
  }

  /**
   * `broadcastNow` for a command's answer, run after the caller's synchronous code, so the answer goes first; returns
   * the call's number. The build that serves it is followed by `<event>Built` with the latest call built, sent even when
   * the data did not change: the page holds the command's button until then (BTN-2066).
   */
  settleNow(event: string, produce: () => unknown): number {
    const call = (this.calls.get(event) ?? 0) + 1
    this.calls.set(event, call)
    this.awaited.set(event, call)
    setImmediate(() => this.buildNow(event, produce))
    return call
  }

  /** Each build is of the latest producer, so it serves every call made so far. */
  private keepBuilt(event: string, data: unknown): void {
    const call = this.calls.get(event) ?? 0
    for (const watcher of this.watchers.get(event) ?? []) watcher.built = { data, call }
  }

  /**
   * Hands `watch` the data of `broadcastSoon` at most once per `windowMs`, also while no page listens (BTN-350): the
   * event log looks at the state the service builds for the page. A page's build since the call is taken as it is.
   * Each watcher of an event keeps its own window (BTN-842: the demo's watcher had replaced the event log's).
   */
  watch(event: string, watch: (data: unknown) => void, windowMs: number): void {
    const watchers = this.watchers.get(event) ?? []
    watchers.push({ watch, windowMs, at: -Infinity, pending: null, built: null })
    this.watchers.set(event, watchers)
  }

  private watchSoon(event: string, produce: () => unknown): void {
    for (const watcher of this.watchers.get(event) ?? []) this.watchOne(event, watcher, produce)
  }

  private watchOne(event: string, watcher: Watcher, produce: () => unknown): void {
    const call = this.calls.get(event) ?? 0
    if (watcher.pending !== null) {
      watcher.pending.produce = produce
      watcher.pending.call = call
      return
    }
    const slot = { produce, call }
    watcher.pending = slot
    setTimeout(() => {
      watcher.pending = null
      watcher.at = Date.now()
      const built = watcher.built
      try {
        let data: unknown
        if (built !== null && built.call >= slot.call) data = built.data
        else {
          data = slot.produce()
          // The other watchers of the event take this build instead of making their own.
          this.keepBuilt(event, data)
        }
        watcher.watch(data)
      } catch (error) {
        console.error(`events: the watcher of ${event} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      }
    }, Math.max(0, watcher.at + watcher.windowMs - Date.now())).unref?.()
  }

  /** Until `release`, `broadcastSoon` and `broadcastNow` of the event only mark that a change waits. */
  hold(event: string): void {
    this.held.set(event, false)
  }

  /** Ends `hold`; changes that waited are sent as one. */
  release(event: string, produce: () => unknown): void {
    const waiting = this.held.get(event) === true
    this.held.delete(event)
    if (waiting) this.broadcastSoon(event, produce)
  }

  private keptBack(event: string): boolean {
    if (!this.held.has(event)) return false
    this.held.set(event, true)
    return true
  }

  /** Sends the event every time, unlike `broadcast`: it says something happened, not what the data is now. */
  signal(event: string, data: unknown): void {
    this.send(formatEvent(event, data))
  }
}

/**
 * `broadcastSoon` of a producer declared after the code that reports its changes (BTN-1285). A change reported before
 * `ready`, here or to the hub itself, only marks that one waits: its watchers' timers would reach the producer before
 * its declaration while the service still starts, and on a Postgres each of the start's queries lets timers run
 * (BTN-2161). `ready` sends that change once, and every change after it goes as usual.
 */
export function readyBroadcast(hub: EventHub, event: string): { changed: () => void; ready: (produce: () => unknown) => void } {
  let produce: () => unknown = () => undefined
  hub.hold(event)
  return {
    changed: () => hub.broadcastSoon(event, () => produce()),
    ready: (given) => {
      produce = given
      hub.release(event, given)
    },
  }
}

/**
 * The entries of a keyed part by their ids, of an `OWN_KEYS` part by its keys; `null` — not an array of entries with
 * ids of their own, or not a dictionary.
 */
function entriesOf(value: unknown, field: string): Entries | null {
  if (field === OWN_KEYS) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const json = new Map(Object.entries(value).flatMap(([key, entry]) => (entry === undefined ? [] : [[key, JSON.stringify(entry)] as const])))
    return { own: true, order: [...json.keys()], json }
  }
  if (!Array.isArray(value)) return null
  const json = new Map<string, string>()
  for (const entry of value as unknown[]) {
    const id = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>)[field] : undefined
    if (typeof id !== 'string' || json.has(id)) return null
    json.set(id, JSON.stringify(entry))
  }
  return { own: false, order: [...json.keys()], json }
}
