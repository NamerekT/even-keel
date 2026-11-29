import { describe, expect, it } from 'vitest'
import { ADDRESS_KEY_TRIES, HUB_KEY_TRIES, KEY_TRIES_MS, KeyTries } from './key-tries.js'

function triesAt() {
  const clock = { now: 1_000_000 }
  const lines: string[] = []
  const tries = new KeyTries({ now: () => clock.now, log: (line) => lines.push(line) })
  return { tries, clock, lines }
}

describe('KeyTries: wrong owner keys (BTN-1853)', () => {
  it('pauses an address after its limit of wrong keys until its window ends, and only that address', () => {
    const { tries, clock } = triesAt()
    for (let i = 0; i < ADDRESS_KEY_TRIES; i++) {
      expect(tries.wait('100.64.0.9')).toBe(0)
      tries.failed('100.64.0.9')
    }
    expect(tries.wait('100.64.0.9')).toBe(KEY_TRIES_MS)
    expect(tries.wait('100.64.0.10')).toBe(0)
    clock.now += KEY_TRIES_MS - 1
    expect(tries.wait('100.64.0.9')).toBe(1)
    clock.now += 1
    expect(tries.wait('100.64.0.9')).toBe(0)
  })

  it('pauses every address once the hub as a whole had its limit, so new addresses do not reset it', () => {
    const { tries } = triesAt()
    for (let i = 0; i < HUB_KEY_TRIES; i++) tries.failed(`198.51.100.${i}`)
    expect(tries.wait('203.0.113.1')).toBe(KEY_TRIES_MS)
  })

  it('logs the address and the count once, when the limit is reached', () => {
    const { tries, lines } = triesAt()
    for (let i = 0; i < ADDRESS_KEY_TRIES + 3; i++) tries.failed('100.64.0.9')
    expect(lines).toEqual([`access: ${ADDRESS_KEY_TRIES} wrong owner keys from 100.64.0.9 in ${KEY_TRIES_MS / 60_000} min; the key is refused from it for the rest of that time`])
  })

  it('keeps an address out of the log as it came when it holds anything but an address', () => {
    const { tries, lines } = triesAt()
    for (let i = 0; i < ADDRESS_KEY_TRIES; i++) tries.failed('1.2.3.4\nforged line')
    expect(lines[0]).toContain('from 1.2.3.4?forged?line in')
  })
})
