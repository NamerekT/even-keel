import { expect, it } from 'vitest'
import { memoryDatabase } from '../storage/memory.js'
import { FakeAuthenticator } from './authenticator.fixture.js'
import { hostnameOf } from '../guard.js'
import { passkeyHost } from './passkey-host.js'
import { CHALLENGE_MS, PasskeyDesk, PENDING_LIMIT } from './passkeys.js'
import { ensureOwner, passkeysOf } from './store.js'

const HOST = 'hub.example.com'
const ORIGIN = `https://${HOST}`

async function deskOf() {
  const db = await memoryDatabase()
  const owner = await ensureOwner(db)
  let now = new Date('2026-11-24T08:00:00.000Z')
  const changes = { count: 0 }
  const desk = new PasskeyDesk(db, owner.id, { clock: () => now, changed: () => changes.count++ })
  return { db, owner, desk, changes, later: (ms: number) => (now = new Date(now.getTime() + ms)) }
}

async function registered(desk: PasskeyDesk, authenticator = new FakeAuthenticator()) {
  const options = await desk.registrationOptions(HOST)
  const passkey = await desk.register({ host: HOST, origin: ORIGIN, response: authenticator.create(options, ORIGIN), name: 'Chrome on Windows' })
  return { authenticator, passkey }
}

it('registers a passkey on the page host and signs in with it, its counter kept', async () => {
  const { db, owner, desk } = await deskOf()
  const { authenticator, passkey } = await registered(desk)
  expect(passkey).toMatchObject({ credentialId: authenticator.credentialId, host: HOST, name: 'Chrome on Windows', counter: 0 })
  const options = await desk.authenticationOptions(HOST)
  expect(options.rpId).toBe(HOST)
  expect(await desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(options, ORIGIN) })).toMatchObject({ credentialId: passkey.credentialId })
  expect((await passkeysOf(db, owner.id))[0]).toMatchObject({ counter: 1, usedAt: '2026-11-24T08:00:00.000Z' })
})

it('does not sign in with a passkey made on another host name, nor with a challenge used or never given', async () => {
  const { desk } = await deskOf()
  const { authenticator } = await registered(desk)
  const elsewhere = await desk.authenticationOptions('other.example.com')
  await expect(desk.authenticate({ host: 'other.example.com', origin: 'https://other.example.com', response: authenticator.get(elsewhere, 'https://other.example.com') })).rejects.toThrow()
  const options = await desk.authenticationOptions(HOST)
  const answer = authenticator.get(options, ORIGIN)
  await desk.authenticate({ host: HOST, origin: ORIGIN, response: answer })
  await expect(desk.authenticate({ host: HOST, origin: ORIGIN, response: answer })).rejects.toThrow()
  await expect(desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get({ ...options, challenge: 'bm90LWdpdmVu' }, ORIGIN) })).rejects.toThrow()
})

it('refuses an answer for another RP ID or origin, and a challenge past its time', async () => {
  const { desk, later } = await deskOf()
  const { authenticator } = await registered(desk)
  const options = await desk.authenticationOptions(HOST)
  await expect(desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(options, ORIGIN, 'other.example.com') })).rejects.toThrow()
  const second = await desk.authenticationOptions(HOST)
  await expect(desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(second, 'https://evil.example.net') })).rejects.toThrow()
  const third = await desk.authenticationOptions(HOST)
  later(10 * 60_000)
  await expect(desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(third, ORIGIN) })).rejects.toThrow()
})

it('refuses a ceremony on a page opened by an IP address, v4 or v6, with a code, not options with an IP RP ID (BTN-1632)', async () => {
  const { desk } = await deskOf()
  for (const header of ['127.0.0.1:4747', '192.168.1.20', '[::1]:4747', '[fe80::1]']) {
    const host = hostnameOf(header)!
    expect(host).toMatch(/^[\d.:a-f]+$/)
    expect(passkeyHost(host)).toBe(false)
    await expect(desk.registrationOptions(host)).rejects.toMatchObject({ notice: { code: 'auth.passkeyByName' } })
    await expect(desk.authenticationOptions(host)).rejects.toMatchObject({ notice: { code: 'auth.passkeyByName' } })
  }
  await expect(desk.authenticationOptions('')).rejects.toMatchObject({ notice: { code: 'auth.passkeyByName' } })
  for (const name of ['localhost', HOST, 'pc.tail1234.ts.net']) expect(passkeyHost(name)).toBe(true)
  expect((await desk.registrationOptions('localhost')).rp.id).toBe('localhost')
})

it('offers a new registration without the passkeys already on the host, and removes one', async () => {
  const { db, owner, desk } = await deskOf()
  const { passkey } = await registered(desk)
  expect((await desk.registrationOptions(HOST)).excludeCredentials?.map((each) => each.id)).toEqual([passkey.credentialId])
  expect((await desk.registrationOptions('other.example.com')).excludeCredentials).toEqual([])
  expect(await desk.remove(passkey.credentialId)).toBe(true)
  expect(await passkeysOf(db, owner.id)).toEqual([])
})

it('tells the pages on a passkey made, used or removed, not on a removal that found none (BTN-1662)', async () => {
  const { desk, changes } = await deskOf()
  const { authenticator, passkey } = await registered(desk)
  expect(changes.count).toBe(1)
  const options = await desk.authenticationOptions(HOST)
  await desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(options, ORIGIN) })
  expect(changes.count).toBe(2)
  expect(await desk.remove(passkey.credentialId)).toBe(true)
  expect(changes.count).toBe(3)
  expect(await desk.remove(passkey.credentialId)).toBe(false)
  expect(changes.count).toBe(3)
})

it('refuses a new ceremony past the pending limit instead of evicting the owner one, and takes new ones once they expire (BTN-1874)', async () => {
  const { desk, later } = await deskOf()
  const { authenticator } = await registered(desk)
  const owner = await desk.authenticationOptions(HOST)
  for (let count = 1; count < PENDING_LIMIT; count++) await desk.authenticationOptions(HOST)
  await expect(desk.authenticationOptions(HOST)).rejects.toMatchObject({ notice: { code: 'auth.passkeySlowDown' } })
  await expect(desk.registrationOptions(HOST)).rejects.toMatchObject({ notice: { code: 'auth.passkeySlowDown' } })
  expect(await desk.authenticate({ host: HOST, origin: ORIGIN, response: authenticator.get(owner, ORIGIN) })).toMatchObject({ credentialId: authenticator.credentialId })
  await desk.authenticationOptions(HOST)
  later(CHALLENGE_MS)
  for (let count = 0; count < PENDING_LIMIT; count++) await desk.authenticationOptions(HOST)
})
