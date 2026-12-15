import { describe, expect, it } from 'vitest'
import { deviceIdOf } from '../../../src/notify/webpush/devices.js'
import { browserDeviceId, keyMatches, pushSupportOf, shadeToClear, type PushEnvironment } from './webPush.js'

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const SAFARI_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

const desktop: PushEnvironment = { secure: true, userAgent: CHROME_WINDOWS, touchPoints: 0, standalone: false, push: true, permission: 'default' }

describe('pushSupportOf', () => {
  it('is ok in a desktop browser over HTTPS', () => {
    expect(pushSupportOf(desktop)).toBe('ok')
  })

  it('asks for HTTPS first, even on an iPhone', () => {
    expect(pushSupportOf({ ...desktop, secure: false, push: false })).toBe('insecure')
    expect(pushSupportOf({ ...desktop, secure: false, userAgent: SAFARI_IPHONE, touchPoints: 5, push: false })).toBe('insecure')
  })

  it('sends an iPhone browser tab to the Home Screen app', () => {
    expect(pushSupportOf({ ...desktop, userAgent: SAFARI_IPHONE, touchPoints: 5, push: false })).toBe('iosBrowser')
  })

  it('knows an iPad behind its desktop user agent by touch', () => {
    expect(pushSupportOf({ ...desktop, userAgent: SAFARI_IPAD, touchPoints: 5, push: false })).toBe('iosBrowser')
    expect(pushSupportOf({ ...desktop, userAgent: SAFARI_IPAD, touchPoints: 0, push: false })).toBe('unsupported')
  })

  it('lets the Home Screen app of an iPhone turn pushes on', () => {
    expect(pushSupportOf({ ...desktop, userAgent: SAFARI_IPHONE, touchPoints: 5, standalone: true })).toBe('ok')
  })

  it('says a browser without the push API cannot', () => {
    expect(pushSupportOf({ ...desktop, push: false })).toBe('unsupported')
  })

  it('says notifications are blocked when the browser refused them', () => {
    expect(pushSupportOf({ ...desktop, permission: 'denied' })).toBe('blocked')
  })
})

describe('browserDeviceId', () => {
  it('is the id the service gives the same endpoint', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc:DEF-123_456'
    expect(await browserDeviceId(endpoint)).toBe(deviceIdOf(endpoint))
  })
})

describe('keyMatches', () => {
  const key = 'BAECAwQ'
  it('compares a subscription key with the channel key', () => {
    expect(keyMatches(new Uint8Array([4, 1, 2, 3, 4]).buffer, key)).toBe(true)
    expect(keyMatches(new Uint8Array([4, 1, 2, 3, 5]).buffer, key)).toBe(false)
    expect(keyMatches(null, key)).toBe(false)
  })
})

describe('shadeToClear', () => {
  it('takes the notifications of closed events and every "Answered" replacement, leaving news and open questions', () => {
    const shown = [
      { tag: 'closed-1', data: {} },
      { tag: 'open-1', data: {} },
      { tag: 'replaced', data: { closed: true } },
      { tag: '', data: null },
    ]
    expect(shadeToClear(shown, ['closed-1', 'gone']).map((each) => each.tag)).toEqual(['closed-1', 'replaced'])
  })
})
