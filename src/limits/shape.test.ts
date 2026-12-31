import { describe, expect, it } from 'vitest'
import { answerShape } from './shape.js'

describe('answerShape', () => {
  it('gives the names and types of nested fields and no values', () => {
    const body = { login: 'john-doe', paid: true, left: null, quota_snapshots: { chat: { remaining: 12 } } }
    expect(answerShape(body)).toBe('{login: string, paid: boolean, left: null, quota_snapshots: {chat: {remaining: number}}}')
  })

  it('gives each shape an array holds once', () => {
    const body = { items: [{ sku: 'a' }, { sku: 'b' }, 3], none: [] }
    expect(answerShape(body)).toBe('{items: [{sku: string} | number], none: []}')
  })

  it('hides a key that does not read as a field name', () => {
    const body = { 'john.doe@example.com': 1, '5f0c2a8e-1111-2222-3333-444455556666': 2, [`gho_${'x'.repeat(36)}`]: 3 }
    expect(answerShape(body)).toBe('{?: number}')
  })

  it('says of an answer that was not JSON', () => {
    expect(answerShape(undefined)).toBe('not JSON')
  })

  it('stops at a bounded depth and length', () => {
    let deep: unknown = 1
    for (let level = 0; level < 10000; level += 1) deep = { next: deep }
    expect(answerShape(deep)).toContain('next: …')
    const wide = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`field_${index}`, index]))
    expect(answerShape(wide).length).toBeLessThanOrEqual(4000)
    expect(answerShape(wide).endsWith('…')).toBe(true)
  })
})
