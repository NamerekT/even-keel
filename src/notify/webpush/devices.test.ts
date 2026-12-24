import { createECDH } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTIFY, type NotifySettings } from '../model.js'
import { deviceIdOf, PushDevices, type PushSecret } from './devices.js'

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

function subscription(endpoint: string) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } }
}

function setup(start: Partial<NotifySettings> = {}) {
  let settings: NotifySettings = { ...DEFAULT_NOTIFY, ...start }
  const secrets: Record<string, PushSecret> = {}
  const devices = new PushDevices({
    settings: () => settings,
    save: (next) => (settings = next),
    secret: (channel) => secrets[channel],
    setSecret: (channel, secret) => (secrets[channel] = secret),
    language: () => 'ru',
    now: () => new Date('2026-12-08T10:00:00Z'),
  })
  return { devices, secrets, settings: () => settings }
}

describe('PushDevices', () => {
  it('makes the channel and its keys on the first key asked, and gives the same after', () => {
    const { devices, secrets, settings } = setup()
    const first = devices.key()
    expect(settings().channels).toEqual([{ id: first.channel, kind: 'webpush', name: 'Браузер и телефон', address: '', events: ['ask', 'push', 'chainHeld', 'chainAtStop', 'limitSwitch', 'limitWait', 'red', 'fixRed', 'signInEnds', 'resetEnds'] }])
    expect(secrets[first.channel]).toEqual({ vapid: { publicKey: first.key, privateKey: expect.any(String) }, devices: [] })
    expect(devices.key()).toEqual(first)
    expect(settings().channels).toHaveLength(1)
  })

  it('adds a browser once by its endpoint, named by its user agent, and shows it without the endpoint', () => {
    const { devices } = setup()
    const { channel, key } = devices.key()
    devices.add(subscription('https://fcm.googleapis.com/fcm/send/a'), CHROME_WINDOWS)
    devices.add(subscription('https://fcm.googleapis.com/fcm/send/a'), CHROME_WINDOWS)
    devices.add(subscription('https://web.push.apple.com/b'), SAFARI_IPHONE)
    const view = devices.view()
    expect(view[channel]).toEqual({
      key,
      devices: [
        { id: deviceIdOf('https://fcm.googleapis.com/fcm/send/a'), browser: 'Chrome', system: 'Windows', at: '2026-12-08T10:00:00.000Z' },
        { id: deviceIdOf('https://web.push.apple.com/b'), browser: 'Safari', system: 'iPhone', at: '2026-12-08T10:00:00.000Z' },
      ],
    })
    expect(JSON.stringify(view)).not.toContain('fcm.googleapis.com')
  })

  it('adds the desktop app by the id its page made, without keys, and knows whether it is on', () => {
    const { devices } = setup()
    const { channel } = devices.key()
    const endpoint = 'app:0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11'
    devices.add({ endpoint, keys: { p256dh: '', auth: '' } }, `${CHROME_WINDOWS} EvenKeel/0.1.0`)
    expect(devices.view()[channel]?.devices).toMatchObject([{ id: deviceIdOf(endpoint), browser: 'Even Keel app', system: 'Windows' }])
    expect(devices.has(deviceIdOf(endpoint))).toBe(true)
    devices.remove(deviceIdOf(endpoint))
    expect(devices.has(deviceIdOf(endpoint))).toBe(false)
    expect(() => devices.add({ endpoint: 'app:short', keys: { p256dh: '', auth: '' } }, undefined)).toThrow()
  })

  it('removes a browser by its id, and drops the ones the push service gave up', () => {
    const { devices } = setup()
    const { channel } = devices.key()
    devices.add(subscription('https://push.example.com/a'), CHROME_WINDOWS)
    devices.add(subscription('https://push.example.com/b'), CHROME_WINDOWS)
    devices.add(subscription('https://push.example.com/c'), CHROME_WINDOWS)
    devices.remove(deviceIdOf('https://push.example.com/a'))
    devices.drop(channel, [deviceIdOf('https://push.example.com/b')])
    expect(devices.view()[channel]?.devices.map((each) => each.id)).toEqual([deviceIdOf('https://push.example.com/c')])
  })

  it('refuses a subscription that is not one, and one before the channel exists', () => {
    const { devices } = setup()
    expect(() => devices.add(subscription('https://push.example.com/a'), CHROME_WINDOWS)).toThrow()
    devices.key()
    expect(() => devices.add({ endpoint: 'http://push.example.com/a', keys: subscription('x').keys }, CHROME_WINDOWS)).toThrow()
    expect(() => devices.add({ endpoint: 'https://push.example.com/a', keys: { p256dh: 'short', auth: 'x' } }, CHROME_WINDOWS)).toThrow()
  })

  it('sees no push channel in a secret that is not a push secret', () => {
    const { devices, secrets } = setup()
    const { channel } = devices.key()
    secrets[channel] = { nonsense: true } as unknown as PushSecret
    expect(devices.view()).toEqual({})
  })
})
