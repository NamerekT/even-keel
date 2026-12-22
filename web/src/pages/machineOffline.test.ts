import { describe, expect, it } from 'vitest'
import type { MachinePage } from '../../../src/state.js'
import { offTheLink } from './MachinePage.js'

type Page = Pick<MachinePage, 'own' | 'online' | 'build' | 'streamHeld'>
const page = (change: Partial<Page> = {}): Page => ({ own: false, online: false, ...change })
const NOW = Date.UTC(2026, 11, 22, 12)

describe('offTheLink (BTN-2236)', () => {
  it('says how long a machine elsewhere has been off the link', () => {
    expect(offTheLink(page(), NOW - 2 * 3_600_000, NOW)).toEqual({ ms: 2 * 3_600_000 })
  })

  it('names no time the hub does not know: it restarted since, or the card is not read yet', () => {
    expect(offTheLink(page(), null, NOW)).toEqual({ ms: null })
    expect(offTheLink(page(), undefined, NOW)).toEqual({ ms: null })
  })

  it('is silent for a machine on the link and for the own one', () => {
    expect(offTheLink(page({ online: true }), NOW - 5, NOW)).toBeNull()
    expect(offTheLink(page({ own: true }), null, NOW)).toBeNull()
  })

  it('leaves the word to the band that knows the cause: another protocol, a proxy that holds the stream', () => {
    expect(offTheLink(page({ build: { gap: 'protocol', hubApi: 5, hub: {} } as unknown as MachinePage['build'] }), null, NOW)).toBeNull()
    expect(offTheLink(page({ streamHeld: 1 }), null, NOW)).toBeNull()
  })
})
