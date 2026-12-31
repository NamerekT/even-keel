import { describe, expect, it } from 'vitest'
import { PLAN_RETRY_MS, PlanHolds } from './planHolds.js'

const AT = '2026-12-02T21:42:23.000Z'
const LOGIN = Date.parse('2026-12-20T23:46:15.000Z')
const after = (ms: number) => new Date(Date.parse(AT) + ms)

describe('PlanHolds (BTN-2013)', () => {
  it('holds a folder whose plan was refused for an hour, then lets one launch try it again', () => {
    const holds = new PlanHolds()
    expect(holds.of('work', after(0), LOGIN)).toBeUndefined()
    expect(holds.note('work', AT, LOGIN)).toBe(true)
    expect(holds.of('work', after(PLAN_RETRY_MS - 1), LOGIN)).toBe(AT)
    expect(holds.of('other', after(0), LOGIN)).toBeUndefined()
    expect(holds.of('work', after(PLAN_RETRY_MS), LOGIN)).toBeUndefined()
  })

  it('lets go of a folder signed in anew', () => {
    const holds = new PlanHolds()
    holds.note('work', AT, LOGIN)
    expect(holds.of('work', after(1), LOGIN + 1)).toBeUndefined()
  })

  it('does not hold the folder again for the same refused session seen once more, only for a later refusal', () => {
    const holds = new PlanHolds()
    holds.note('work', AT, LOGIN)
    expect(holds.of('work', after(1), LOGIN + 1)).toBeUndefined()
    expect(holds.note('work', AT, LOGIN + 1)).toBe(false)
    expect(holds.of('work', after(2), LOGIN + 1)).toBeUndefined()
    const later = after(PLAN_RETRY_MS * 2).toISOString()
    expect(holds.note('work', later, LOGIN + 1)).toBe(true)
    expect(holds.of('work', after(PLAN_RETRY_MS * 2 + 1), LOGIN + 1)).toBe(later)
  })

  it('does not hold a folder for a refusal over an hour old, as after a restart', () => {
    const holds = new PlanHolds()
    holds.note('work', AT, LOGIN)
    expect(holds.of('work', after(PLAN_RETRY_MS * 3), LOGIN)).toBeUndefined()
  })

  it('lets go once the account answers again after going silent, not on an answer it never stopped giving (BTN-2729)', () => {
    const holds = new PlanHolds()
    holds.note('work', AT, LOGIN)
    expect(holds.answered('work', true)).toBe(false)
    expect(holds.of('work', after(1), LOGIN)).toBe(AT)
    expect(holds.answered('work', false)).toBe(false)
    expect(holds.answered('work', true)).toBe(true)
    expect(holds.of('work', after(2), LOGIN)).toBeUndefined()
  })
})
