import { setTimeout as wait } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { BIG, BIG_LIMIT, bytes, grown } from './files.fixture.js'

describe('the measure of what a file adds to the memory', { timeout: BIG_LIMIT }, () => {
  /** Passes the large file by, `keep` of every piece. */
  const pass = (keep: (piece: Buffer) => void) =>
    grown(async () => {
      let passed = 0
      for (const piece of bytes(BIG)) {
        keep(piece)
        if (++passed % 32 === 0) await wait(6)
      }
      await wait(50)
    })

  it('counts the bytes held', async () => {
    const held: Buffer[] = []
    expect(await pass((piece) => void held.push(piece))).toBeGreaterThan(BIG / 2)
    expect(held).toHaveLength(BIG / held[0]!.length)
  })

  it('does not count the garbage', async () => {
    expect(await pass(() => {})).toBeLessThan(BIG / 2)
  })
})
