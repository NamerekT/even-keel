import { describe, expect, it } from 'vitest'
import { closePackages, parsePackagesClosed } from './packagesClosed.js'

describe('the closed "Project packages changed" banners (BTN-2041)', () => {
  it('reads a list of session ids and nothing else', () => {
    expect(parsePackagesClosed(null)).toEqual([])
    expect(parsePackagesClosed('["s-1","s-2"]')).toEqual(['s-1', 's-2'])
    expect(parsePackagesClosed('["s-1",2]')).toEqual([])
    expect(parsePackagesClosed('{"s-1":true}')).toEqual([])
    expect(parsePackagesClosed('not json')).toEqual([])
  })

  it('moves a closed session last and keeps the latest 200', () => {
    expect(closePackages(['s-1', 's-2'], 's-1')).toEqual(['s-2', 's-1'])
    const many = Array.from({ length: 200 }, (_, index) => `s-${index}`)
    const next = closePackages(many, 'new')
    expect(next).toHaveLength(200)
    expect(next[0]).toBe('s-1')
    expect(next.at(-1)).toBe('new')
  })
})
