import { open, stat } from 'node:fs/promises'
import { lineSlices } from './lines.js'

export interface Fold<S> {
  push(line: string): void
  summary(): S
}

export interface FoldCacheOptions {
  /** A fold nobody read for this long is dropped. */
  idleMs?: number
  /** The file bytes the folds together may stand for; past it the least recently read go, never the latest. */
  maxBytes?: number
}

const IDLE_MS = 2 * 60_000
const MAX_BYTES = 256 * 1024 * 1024
/** The bytes at the start of the file compared on each growth: a different start is a rewritten file, folded anew. */
const HEAD = 256

interface Entry {
  file: string
  fold: Fold<unknown>
  ino: number
  size: number
  mtimeMs: number
  /** The offset just past the last line folded; a line still being written stays past it. */
  offset: number
  head: Buffer
  running?: Promise<unknown>
  queued?: Promise<unknown>
  timer?: NodeJS.Timeout
}

/**
 * Folds of transcripts kept between reads (BTN-1838): a transcript is only appended to, so a read folds the lines
 * written since the last one, and readers of one file at the same time wait for the same read. Reading the whole file
 * on every request held a string of it per request, and a page polling a 96 MB transcript ran the process out of heap.
 */
export class FoldCache {
  private readonly entries = new Map<string, Entry>()
  private readonly idleMs: number
  private readonly maxBytes: number

  constructor({ idleMs = IDLE_MS, maxBytes = MAX_BYTES }: FoldCacheOptions = {}) {
    this.idleMs = idleMs
    this.maxBytes = maxBytes
  }

  get size(): number {
    return this.entries.size
  }

  /** The summary of `file` folded by `make`'s fold, one fold per `kind`; `undefined` — the file is gone. */
  summary<S>(file: string, kind: string, make: () => Fold<S>): Promise<S | undefined> {
    const key = `${kind}\0${file}`
    const entry = this.entries.get(key) ?? { file, fold: make(), ino: -1, size: -1, mtimeMs: -1, offset: 0, head: Buffer.alloc(0) }
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.idle(key, entry)
    if (entry.queued !== undefined) return entry.queued as Promise<S | undefined>
    if (entry.running === undefined) return this.run(key, entry, make)
    const next = () => this.run(key, entry, make)
    return (entry.queued = entry.running.then(next, next)) as Promise<S | undefined>
  }

  private run<S>(key: string, entry: Entry, make: () => Fold<S>): Promise<S | undefined> {
    entry.queued = undefined
    const running = this.update(key, entry, make).finally(() => {
      if (entry.running === running) entry.running = undefined
    })
    entry.running = running
    return running
  }

  private async update<S>(key: string, entry: Entry, make: () => Fold<S>): Promise<S | undefined> {
    try {
      const info = await stat(entry.file)
      if (!info.isFile()) throw Object.assign(new Error(`${entry.file} is not a file`), { code: 'ENOENT' })
      if (info.ino === entry.ino && info.size === entry.size && info.mtimeMs === entry.mtimeMs) return entry.fold.summary() as S
      const head = await readHead(entry.file)
      const appended = info.ino === entry.ino && info.size > entry.size && entry.offset <= info.size && head.subarray(0, entry.head.length).equals(entry.head)
      if (!appended) {
        entry.fold = make()
        entry.offset = 0
      }
      entry.head = head
      for await (const { lines, next } of lineSlices(entry.file, entry.offset, info.size)) {
        for (const line of lines) entry.fold.push(line)
        entry.offset = next
      }
      entry.ino = info.ino
      entry.size = info.size
      entry.mtimeMs = info.mtimeMs
      this.trim(key)
      return entry.fold.summary() as S
    } catch (error) {
      this.drop(key, entry)
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
      throw error
    }
  }

  private idle(key: string, entry: Entry): void {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      if (entry.running !== undefined) this.idle(key, entry)
      else this.drop(key, entry)
    }, this.idleMs)
    entry.timer.unref()
  }

  private trim(latest: string): void {
    let total = 0
    for (const entry of this.entries.values()) total += Math.max(0, entry.size)
    for (const [key, entry] of this.entries) {
      if (total <= this.maxBytes) return
      if (key === latest) continue
      total -= Math.max(0, entry.size)
      this.drop(key, entry)
    }
  }

  private drop(key: string, entry: Entry): void {
    if (this.entries.get(key) !== entry) return
    clearTimeout(entry.timer)
    this.entries.delete(key)
  }
}

/** The folds of every agent's transcripts in the process, under one byte budget; kinds of other agents than Claude carry its name. */
export const transcriptFolds = new FoldCache()

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(HEAD)
    const { bytesRead } = await handle.read(buffer, 0, HEAD, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}
