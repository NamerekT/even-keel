import { describe, expect, it } from 'vitest'
import { pageAfterFailure } from './MachinePage.js'

describe('pageAfterFailure (BTN-2236)', () => {
  const page = { id: 'machine-1' }

  it('keeps the page read before when the read failed for another reason than the machine itself', () => {
    expect(pageAfterFailure(page, 'request.noAnswer')).toBe(page)
    expect(pageAfterFailure(page, 'request.failed')).toBe(page)
  })

  it('says the machine is gone once the hub says so', () => {
    expect(pageAfterFailure(page, 'machines.unknown')).toBe(false)
  })

  it('has nothing to keep when the first read failed', () => {
    expect(pageAfterFailure(null, 'request.noAnswer')).toBe(false)
  })
})
