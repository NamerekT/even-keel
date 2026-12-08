import { createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encryptPayload, MAX_PAYLOAD, newVapidKeys, VAPID_SUBJECT, vapidAuthorization } from './crypto.js'
import { TestReceiver } from './receiver.fixture.js'

const b64 = (value: string) => Buffer.from(value, 'base64url')

describe('encryptPayload', () => {
  it('gives the message of RFC 8291 appendix A', () => {
    const body = encryptPayload(
      Buffer.from('When I grow up, I want to be a watermelon'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { privateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
      b64('DGv6ra1nlYgDCS1FRnbzlw'),
    )
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })

  it('is read back by the receiver with a fresh key and salt each time', () => {
    const receiver = new TestReceiver()
    const text = JSON.stringify({ title: 'shop-app · SHOP-142', body: 'Ждёт ответа' })
    const first = encryptPayload(Buffer.from(text), receiver.keys())
    const second = encryptPayload(Buffer.from(text), receiver.keys())
    expect(first.equals(second)).toBe(false)
    expect(receiver.decrypt(first)).toBe(text)
  })

  it('refuses a payload over one record', () => {
    const keys = new TestReceiver().keys()
    expect(encryptPayload(Buffer.alloc(MAX_PAYLOAD, 'a'), keys).length).toBeLessThanOrEqual(4096)
    expect(() => encryptPayload(Buffer.alloc(MAX_PAYLOAD + 1, 'a'), keys)).toThrow(/over/)
  })
})

describe('vapidAuthorization', () => {
  it('signs a token for the push service origin that the public key verifies', () => {
    const keys = newVapidKeys()
    expect(b64(keys.publicKey)).toHaveLength(65)
    const now = new Date('2026-12-08T10:00:00Z')
    const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, now)
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!
    expect(match[4]).toBe(keys.publicKey)
    expect(JSON.parse(b64(match[2]!).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: now.getTime() / 1000 + 12 * 3600, sub: VAPID_SUBJECT })
    const raw = b64(keys.publicKey)
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' })
    expect(verify('sha256', Buffer.from(`${match[1]}.${match[2]}`), { key, dsaEncoding: 'ieee-p1363' }, b64(match[3]!))).toBe(true)
  })
})
