import { createECDH, createPrivateKey, createCipheriv, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto'

/**
 * The application server's keys (VAPID, RFC 8292): Even Keel makes them when the first browser turns pushes on and
 * keeps them with the channel's secret. `publicKey` — the raw uncompressed point (65 bytes), what the browser's
 * `applicationServerKey` takes; `privateKey` — the JWK `d`; both base64url.
 */
export interface VapidKeys {
  publicKey: string
  privateKey: string
}

export function newVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publicKey.export({ format: 'jwk' })
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, 'base64url'), Buffer.from(pub.y!, 'base64url')])
  return { publicKey: raw.toString('base64url'), privateKey: privateKey.export({ format: 'jwk' }).d! }
}

/** Who the push service may write to about this sender (`sub`); Apple refuses a token without one. */
export const VAPID_SUBJECT = 'https://github.com/NamerekT/even-keel'

/** Push services refuse a token valid for more than a day; 12 hours leaves room for a clock off by some. */
const VAPID_TTL_S = 12 * 3600

/** The `Authorization` header of a push to `endpoint`: a JWT signed ES256 for the push service's origin. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now: Date): string {
  const raw = Buffer.from(keys.publicKey, 'base64url')
  const key = createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33, 65).toString('base64url') },
    format: 'jwk',
  })
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + VAPID_TTL_S, sub: VAPID_SUBJECT }
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`
  const signature = sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `vapid t=${data}.${signature}, k=${keys.publicKey}`
}

/** One record holds the whole message: a push service takes at most 4096 bytes of body. */
const RECORD_SIZE = 4096
const HEADER_SIZE = 16 + 4 + 1 + 65
const TAG_SIZE = 16
/** The most of a payload that fits one record with its delimiter. */
export const MAX_PAYLOAD = RECORD_SIZE - HEADER_SIZE - TAG_SIZE - 1

/** A browser's subscription keys: its public key (`p256dh`) and the auth secret, both base64url. */
export interface ReceiverKeys {
  p256dh: string
  auth: string
}

/**
 * The body of a push, encrypted for one browser (RFC 8291, `aes128gcm` of RFC 8188): the salt, the record size and the
 * sender's one-time public key in the header, then the payload in a single record. `ephemeral` and `salt` — for tests.
 */
export function encryptPayload(payload: Buffer, receiver: ReceiverKeys, ephemeral?: { privateKey: Buffer }, fixedSalt?: Buffer): Buffer {
  if (payload.length > MAX_PAYLOAD) throw new Error(`a push payload of ${payload.length} bytes is over ${MAX_PAYLOAD}`)
  const ecdh = createECDH('prime256v1')
  if (ephemeral === undefined) ecdh.generateKeys()
  else ecdh.setPrivateKey(ephemeral.privateKey)
  const senderPublic = ecdh.getPublicKey()
  const receiverPublic = Buffer.from(receiver.p256dh, 'base64url')
  const shared = ecdh.computeSecret(receiverPublic)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiverPublic, senderPublic])
  const ikm = Buffer.from(hkdfSync('sha256', shared, Buffer.from(receiver.auth, 'base64url'), info, 32))
  const salt = fixedSalt ?? randomBytes(16)
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  // 0x02 ends the last record; no padding.
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(RECORD_SIZE)
  return Buffer.concat([salt, size, Buffer.from([senderPublic.length]), senderPublic, body])
}
