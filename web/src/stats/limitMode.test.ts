import { describe, expect, it } from 'vitest'
import { limitMode } from './taskColumns.js'

const row = (limit5h: number | null, limit: number | null) => ({ limit5h, limit })

describe('limitMode (BTN-2791)', () => {
  it('shows the 5-hour windows as soon as one row has them', () => {
    expect(limitMode([row(null, 3), row(40, null)])).toBe('5h')
  })

  it('shows the week when no row has a 5-hour window', () => {
    expect(limitMode([row(null, null), row(null, 3)])).toBe('7d')
  })

  it('has no column without either', () => {
    expect(limitMode([row(null, null)])).toBeNull()
    expect(limitMode([])).toBeNull()
  })
})
