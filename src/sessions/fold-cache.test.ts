import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FoldCache } from './fold-cache.js'

/** A fold that counts what it was given: the number of lines pushed is the number of lines read from the file. */
class Counting {
  static pushed = 0
  readonly lines: string[] = []

  push(line: string): void {
    Counting.pushed++
    this.lines.push(line)
  }

  summary(): string[] {
    return [...this.lines]
  }
}

const make = () => new Counting()
const linesOf = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `{"n":${from + i}}`)

describe('FoldCache', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-fold-cache-'))
    file = join(dir, 'transcript.jsonl')
    Counting.pushed = 0
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('folds a big transcript once for any number of readers at the same time (BTN-1838)', async () => {
    const lines = linesOf(0, 20_000)
    writeFileSync(file, lines.join('\n') + '\n')
    const cache = new FoldCache()
    const all = await Promise.all(Array.from({ length: 30 }, () => cache.summary(file, 'feed', make)))
    expect(Counting.pushed).toBe(lines.length)
    for (const summary of all) expect(summary).toEqual(lines)
  })

  it('reads only the lines written since the last read', async () => {
    writeFileSync(file, linesOf(0, 100).join('\n') + '\n')
    const cache = new FoldCache()
    expect(await cache.summary(file, 'feed', make)).toHaveLength(100)
    expect(await cache.summary(file, 'feed', make)).toHaveLength(100)
    expect(Counting.pushed).toBe(100)
    appendFileSync(file, linesOf(100, 105).join('\n') + '\n')
    expect(await cache.summary(file, 'feed', make)).toEqual(linesOf(0, 105))
    expect(Counting.pushed).toBe(105)
  })

  it('leaves a line still being written for the next read', async () => {
    writeFileSync(file, '{"n":0}\n{"n":')
    const cache = new FoldCache()
    expect(await cache.summary(file, 'feed', make)).toEqual(['{"n":0}'])
    appendFileSync(file, '1}\n')
    expect(await cache.summary(file, 'feed', make)).toEqual(['{"n":0}', '{"n":1}'])
  })

  it('folds again from the start when the file was cut or rewritten', async () => {
    writeFileSync(file, linesOf(0, 10).join('\n') + '\n')
    const cache = new FoldCache()
    await cache.summary(file, 'feed', make)
    writeFileSync(file, linesOf(50, 52).join('\n') + '\n')
    expect(await cache.summary(file, 'feed', make)).toEqual(linesOf(50, 52))
    writeFileSync(file, ['{"m":1}', ...linesOf(0, 20)].join('\n') + '\n')
    expect(await cache.summary(file, 'feed', make)).toEqual(['{"m":1}', ...linesOf(0, 20)])
  })

  it('keeps a fold of its own for each kind', async () => {
    writeFileSync(file, linesOf(0, 3).join('\n') + '\n')
    const cache = new FoldCache()
    await cache.summary(file, 'feed', make)
    await cache.summary(file, 'record', make)
    await cache.summary(file, 'feed', make)
    expect(Counting.pushed).toBe(6)
  })

  it('answers nothing for a missing file and forgets it', async () => {
    const cache = new FoldCache()
    expect(await cache.summary(join(dir, 'none.jsonl'), 'feed', make)).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  it('drops the folds nobody read for a while', async () => {
    writeFileSync(file, linesOf(0, 3).join('\n') + '\n')
    const cache = new FoldCache({ idleMs: 20 })
    await cache.summary(file, 'feed', make)
    expect(cache.size).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(cache.size).toBe(0)
  })

  it('drops the least recently read folds past its byte budget, keeping the latest', async () => {
    const other = join(dir, 'other.jsonl')
    writeFileSync(file, linesOf(0, 100).join('\n') + '\n')
    writeFileSync(other, linesOf(0, 100).join('\n') + '\n')
    const cache = new FoldCache({ maxBytes: 1_000 })
    await cache.summary(file, 'feed', make)
    await cache.summary(other, 'feed', make)
    expect(cache.size).toBe(1)
    Counting.pushed = 0
    await cache.summary(other, 'feed', make)
    expect(Counting.pushed).toBe(0)
  })
})
