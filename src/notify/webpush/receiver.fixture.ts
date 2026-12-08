import { createDecipheriv, createECDH, hkdfSync, type ECDH } from 'node:crypto'

/** A browser's side of RFC 8291 for tests, written apart from the sender's: its keys and the decryption of a push. */
export class TestReceiver {
  readonly ecdh: ECDH = createECDH('prime256v1')
  readonly auth = Buffer.alloc(16, 7)

  constructor() {
    this.ecdh.generateKeys()
  }

  keys(): { p256dh: string; auth: string } {
    return { p256dh: this.ecdh.getPublicKey('base64url'), auth: this.auth.toString('base64url') }
  }

  decrypt(body: Buffer): string {
    const salt = body.subarray(0, 16)
    const idLength = body[20]!
    const senderPublic = body.subarray(21, 21 + idLength)
    const shared = this.ecdh.computeSecret(senderPublic)
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), this.ecdh.getPublicKey(), senderPublic])
    const ikm = Buffer.from(hkdfSync('sha256', shared, this.auth, info, 32))
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
    const record = body.subarray(21 + idLength)
    const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
    decipher.setAuthTag(record.subarray(record.length - 16))
    const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()])
    if (plain.at(-1) !== 2) throw new Error('no last-record delimiter')
    return plain.subarray(0, -1).toString()
  }
}
