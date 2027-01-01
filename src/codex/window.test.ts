import { describe, expect, it } from 'vitest'
import { compactionLimit } from './window.js'

describe('compactionLimit', () => {
  it('compacts 32k before the window, as Claude does', () => {
    expect(compactionLimit(250_000)).toBe(218_000)
  })

  it("stops at 90% of a window over 320k, Codex's own point", () => {
    expect(compactionLimit(320_000)).toBe(288_000)
    expect(compactionLimit(400_000)).toBe(360_000)
  })
})
