import { describe, expect, it } from 'vitest'
import { compactionLimit } from './window.js'

describe('compactionLimit', () => {
  it('compacts 32k before the window, as Claude does', () => {
    expect(compactionLimit(250_000)).toBe(218_000)
  })
})
