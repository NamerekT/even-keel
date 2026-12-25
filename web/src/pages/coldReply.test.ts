import { describe, expect, it } from 'vitest'
import { coldReply, packagesPrice } from './coldReply.js'

const now = new Date('2026-01-01T12:00:00.000Z')
const session = (lamp: 'waiting' | 'working' | 'error', until: string | null) => ({
  lamp,
  cache: until === null ? null : { ttl: '1h' as const, until },
  contextTokens: 120_000,
})

describe('coldReply', () => {
  it('tells when the cache of a waiting session went cold and how much it rereads', () => {
    expect(coldReply(session('waiting', '2026-01-01T11:20:00.000Z'), now)).toEqual({ since: '2026-01-01T11:20:00.000Z', tokens: 120_000 })
    expect(coldReply(session('error', '2026-01-01T11:20:00.000Z'), now)).not.toBeNull()
  })

  it('lets the reply go as usual while the cache is warm or about to run out', () => {
    expect(coldReply(session('waiting', '2026-01-01T12:40:00.000Z'), now)).toBeNull()
    expect(coldReply(session('waiting', '2026-01-01T12:05:00.000Z'), now)).toBeNull()
  })

  it('takes the cache keep-warm pinged for warm (EKR-143)', () => {
    const pinged = { ...session('waiting', '2026-01-01T11:20:00.000Z'), warm: { at: '2026-01-01T11:15:00.000Z', pings: 1 } }
    expect(coldReply(pinged, now)).toBeNull()
    expect(coldReply(pinged, new Date('2026-01-01T12:30:00.000Z'))).toEqual({ since: '2026-01-01T12:15:00.000Z', tokens: 120_000 })
  })

  it('lets the reply go as usual to a working session and when the cache is not known', () => {
    expect(coldReply(session('working', '2026-01-01T11:20:00.000Z'), now)).toBeNull()
    expect(coldReply(session('waiting', null), now)).toBeNull()
  })

  it('tells of the cold cache of a session asleep until its own alarm (BTN-2462)', () => {
    const asleep = { ...session('working', '2026-01-01T11:20:00.000Z'), wake: { at: '2026-01-01T12:30:00.000Z' } }
    expect(coldReply(asleep, now)).toEqual({ since: '2026-01-01T11:20:00.000Z', tokens: 120_000 })
  })
})

describe('packagesPrice (BTN-2320)', () => {
  const chat = (until: string | null, over: Partial<Parameters<typeof packagesPrice>[0]> = {}) => ({
    ...session('waiting', until),
    packages: { active: ['db'], wanted: ['db', 'tasks'] },
    toolsBreakCache: true as const,
    lastActivityAt: '2026-01-01T11:30:00.000Z',
    ...over,
  })
  const warm = '2026-01-01T12:10:00.000Z'

  it('is the context the next message rereads, while the cache lives', () => {
    expect(packagesPrice(chat(warm), now)).toBe(120_000)
    expect(packagesPrice(chat('2026-01-01T11:50:00.000Z'), now)).toBeNull()
    expect(packagesPrice(chat('2026-01-01T11:50:00.000Z', { lamp: 'working' }), now)).toBe(120_000)
    expect(packagesPrice(chat('2026-01-01T11:50:00.000Z', { lamp: 'working', wake: { at: '2026-01-01T12:30:00.000Z' } }), now)).toBeNull()
  })

  it('is none while the set is the one of the last request, and for an agent that keeps the cache', () => {
    expect(packagesPrice(chat(warm, { packages: { active: ['db'] } }), now)).toBeNull()
    expect(packagesPrice(chat(warm, { packages: undefined }), now)).toBeNull()
    expect(packagesPrice(chat(warm, { toolsBreakCache: undefined }), now)).toBeNull()
  })

  it('takes a cache of unknown lifetime for alive 55 minutes after the last activity', () => {
    expect(packagesPrice(chat(null), now)).toBe(120_000)
    expect(packagesPrice(chat(null, { lastActivityAt: '2026-01-01T11:04:00.000Z' }), now)).toBeNull()
    expect(packagesPrice(chat(null, { lastActivityAt: null }), now)).toBeNull()
  })

  it('is none before the first request: there is nothing to reread', () => {
    expect(packagesPrice(chat(warm, { contextTokens: 0 }), now)).toBeNull()
  })
})
