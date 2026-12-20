const REPORT_EVERY_MS = 60 * 60_000

type Usage = ReturnType<typeof process.memoryUsage>

/** What the stats read of a PGlite: the size of its wasm memory, which grows and never shrinks. */
export interface WasmDatabase {
  readonly closed: boolean
  readonly Module: { readonly wasmMemory: { readonly buffer: { readonly byteLength: number } } }
}

const mb = (bytes: number) => Math.round(bytes / 2 ** 20)

/**
 * What the process's memory consists of, a log line an hour (`docs/service/start.md`, "Diagnostics"). The databases
 * stand apart because `external` counts a wasm memory only until it first grows.
 */
export class MemoryStats {
  private readonly databases = new Map<string, WasmDatabase>()
  private reportedAt: number | undefined

  constructor(
    private readonly enabled: () => boolean,
    private readonly usage: () => Usage = () => process.memoryUsage(),
    private readonly now: () => number = Date.now,
  ) {}

  /** A database opened again under the same name takes the place of the one before. */
  watch(name: string, db: WasmDatabase): void {
    this.databases.set(name, db)
  }

  /** The line when one is due: the first call after it is turned on, then once an hour. */
  report(): string | undefined {
    if (!this.enabled()) {
      this.reportedAt = undefined
      return undefined
    }
    const now = this.now()
    if (this.reportedAt !== undefined && now - this.reportedAt < REPORT_EVERY_MS) return undefined
    this.reportedAt = now
    const { rss, heapTotal, heapUsed, external, arrayBuffers } = this.usage()
    const open = [...this.databases].filter(([, db]) => !db.closed).map(([name, db]) => `${name} ${mb(db.Module.wasmMemory.buffer.byteLength)} MB`)
    const line = `memory: rss ${mb(rss)} MB, JS heap ${mb(heapUsed)} of ${mb(heapTotal)} MB, external ${mb(external)} MB (array buffers ${mb(arrayBuffers)} MB)`
    return open.length === 0 ? line : `${line}; PGlite: ${open.join(', ')}`
  }
}

/** `EVEN_KEEL_MEMORY_STATS=1` in `.env`, read on every call, so a change applies live. */
export const memoryStats = new MemoryStats(() => process.env.EVEN_KEEL_MEMORY_STATS === '1')
