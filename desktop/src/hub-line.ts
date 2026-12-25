import { randomUUID } from 'node:crypto'
import type { AppDown, AppUp } from '../../src/browser/app-call.js'

/** The first tries come quickly: the hub holds the tabs of an app that is gone for 15 s (`Apps`). */
const RETRIES_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
/** Two missed pings of the hub (`APP_PULSE_MS`) and a little. */
const QUIET_MS = 45_000
/** A word that found no way is said again this soon while the line stands. */
const AGAIN_MS = 1_000
/** An answer may carry files. */
const SAY_MS = 5 * 60_000

export interface HubLineDeps {
  /** Asks an address of the hub with the sign-in of its page. */
  ask(url: string, init: { method?: 'POST'; headers?: Record<string, string>; body?: string; signal: AbortSignal }): Promise<Response>
  heard(down: AppDown): void
  log(line: string): void
  /** Tests. */
  retriesMs?: readonly number[]
  quietMs?: number
}

/**
 * The app's line to the hub (BTN-2365, `docs/browser/app.md`): the hub speaks over one long answer, a JSON a line, the app
 * answers by requests of its own. The main process holds it, so a page loaded anew does not break it.
 */
export class HubLine {
  /** Of this run of the app: another run has none of its tabs. */
  readonly id = randomUUID()
  private hub: string | null = null
  private broken: AbortController | undefined
  private timer: NodeJS.Timeout | undefined
  private tries = 0
  /** The hub said hello, and hears the app. */
  private up = false
  private readonly waiting: AppUp[] = []
  private saying = false

  constructor(private readonly deps: HubLineDeps) {}

  /** The hub's origin; `null` — none. */
  to(hub: string | null): void {
    if (hub === this.hub) return
    this.hub = hub
    this.waiting.length = 0
    this.anew()
  }

  /** Opens the line at once: the person has signed in, or the computer woke up and its old line is dead without a word. */
  anew(): void {
    this.broken?.abort()
    this.broken = undefined
    this.up = false
    this.tries = 0
    clearTimeout(this.timer)
    if (this.hub !== null) void this.open(this.hub)
  }

  /** Whether the hub hears the app now. */
  get stands(): boolean {
    return this.up
  }

  say(up: AppUp): void {
    const old = up.kind === 'presence' || up.kind === 'cards' ? this.waiting.findIndex((each, index) => each.kind === up.kind && !(index === 0 && this.saying)) : -1
    if (old < 0) this.waiting.push(up)
    else this.waiting[old] = up
    void this.speak()
  }

  private async open(hub: string): Promise<void> {
    const broken = (this.broken = new AbortController())
    let quiet: NodeJS.Timeout | undefined
    const alive = () => {
      clearTimeout(quiet)
      quiet = setTimeout(() => broken.abort(), this.deps.quietMs ?? QUIET_MS)
    }
    try {
      alive()
      // `live` — this app can show its tabs elsewhere.
      const answer = await this.deps.ask(`${hub}/api/app/line?app=${this.id}&live=1`, { signal: broken.signal })
      if (answer.status !== 200 || answer.body === null) {
        await answer.body?.cancel()
        throw new Error(`the hub answered ${answer.status}`)
      }
      const heard = wordsOf((down) => {
        if (this.broken !== broken) return
        if (down.kind === 'ping') return
        if (down.kind === 'hello') this.joined(down.fresh)
        this.deps.heard(down)
        if (down.kind === 'hello') void this.speak()
      })
      const reader = answer.body.getReader()
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        alive()
        heard(next.value)
      }
    } catch (error) {
      if (this.broken === broken && this.tries === 0) this.deps.log(`the line to the hub: ${(error as Error).message}`)
    } finally {
      clearTimeout(quiet)
    }
    broken.abort()
    if (this.broken !== broken) return
    this.up = false
    const retries = this.deps.retriesMs ?? RETRIES_MS
    this.timer = setTimeout(() => void this.open(hub), retries[Math.min(this.tries++, retries.length - 1)])
  }

  private joined(fresh: boolean): void {
    this.tries = 0
    this.up = true
    // Whoever waited for them has been told that the app is gone.
    if (fresh) this.waiting.splice(0, Infinity, ...this.waiting.filter(({ kind }) => kind === 'presence'))
  }

  private async speak(): Promise<void> {
    if (this.saying) return
    this.saying = true
    try {
      for (let next = this.waiting[0]; next !== undefined && this.up; next = this.waiting[0]) {
        const line = this.broken!
        const heard = await this.tell(next, line)
        if (heard && this.waiting[0] === next) this.waiting.shift()
        if (!heard && this.broken === line && this.up) await new Promise((resolve) => setTimeout(resolve, AGAIN_MS))
      }
    } finally {
      this.saying = false
    }
  }

  /** `false` — it is to be said again. */
  private async tell(up: AppUp, line: AbortController): Promise<boolean> {
    try {
      const answer = await this.deps.ask(`${this.hub}/api/app/say?app=${this.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(up),
        signal: AbortSignal.any([line.signal, AbortSignal.timeout(SAY_MS)]),
      })
      if (answer.status >= 500) {
        await answer.body?.cancel()
        return false
      }
      const { gone } = answer.ok ? ((await answer.json()) as { gone?: boolean }) : {}
      if (gone === true) {
        line.abort()
        return false
      }
      if (!answer.ok) {
        await answer.body?.cancel()
        this.deps.log(`the hub did not take ${up.kind}: ${answer.status}`)
      }
      return true
    } catch {
      return false
    }
  }
}

/** Reads the hub's words from the bytes as they come. A word with files is large: it is put together once, whole. */
function wordsOf(word: (down: AppDown) => void): (chunk: Uint8Array) => void {
  const decoder = new TextDecoder()
  let begun: string[] = []
  return (chunk) => {
    const lines = decoder.decode(chunk, { stream: true }).split('\n')
    for (const [index, part] of lines.entries()) {
      begun.push(part)
      if (index === lines.length - 1) return
      const line = begun.join('')
      begun = []
      if (line !== '') word(JSON.parse(line) as AppDown)
    }
  }
}
