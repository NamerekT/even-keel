import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { decodeClientDataJSON, isoBase64URL } from '@simplewebauthn/server/helpers'
import { fail } from '../notice/notice.js'
import type { Db } from '../storage/database.js'
import { passkeyHost } from './passkey-host.js'
import { addPasskey, OWNER_NAME, passkeyById, passkeyMadeOn, passkeysOf, passkeyUsed, removePasskey, type Passkey, type Person } from './store.js'

/** How long a challenge waits for the browser's answer. */
export const CHALLENGE_MS = 5 * 60_000
const RP_NAME = 'Even Keel'
/** The account a password manager shows for the owner every hub is made with (`OWNER_NAME`); anyone else has their name there. */
const USER_NAME = 'owner'
/**
 * At most this many ceremonies wait at once: the sign-in routes are open to anyone who reaches the page. One more is
 * refused, never let in by evicting an older one, which may be the owner's (BTN-1874).
 */
export const PENDING_LIMIT = 200

export interface PasskeyOptions {
  clock?: () => Date
  /** A passkey made, used or removed: the pages read "Sign-in and devices" anew (the `devices` event, BTN-1662). */
  changed?: () => void
}

interface Pending {
  kind: 'register' | 'signIn'
  host: string
  /** Who registers; `null` — a sign-in, whose passkey tells who. */
  person: string | null
  expires: number
}

/**
 * The WebAuthn ceremonies of the page (BTN-1619, `docs/web/sign-in.md`): a passkey is made and used on the host name
 * the page was opened by — its RP ID — and works only there. Attestation `none`, discoverable credentials.
 */
export class PasskeyDesk {
  /** By the challenge, base64url: an answer names its own. */
  private readonly pending = new Map<string, Pending>()

  private readonly clock: () => Date
  private readonly changed: () => void

  constructor(
    private readonly db: Db,
    options: PasskeyOptions = {},
  ) {
    this.clock = options.clock ?? (() => new Date())
    this.changed = options.changed ?? (() => {})
  }

  list(person: string): Promise<Passkey[]> {
    return passkeysOf(this.db, person)
  }

  /** Whether anybody can sign in by a passkey on this host. */
  madeOn(host: string): Promise<boolean> {
    return passkeyMadeOn(this.db, host)
  }

  async remove(person: string, credentialId: string): Promise<boolean> {
    const removed = await removePasskey(this.db, person, credentialId)
    if (removed) this.changed()
    return removed
  }

  async registrationOptions(person: Pick<Person, 'id' | 'name'>, host: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
    byName(host)
    const existing = (await this.list(person.id)).filter((passkey) => passkey.host === host)
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: host,
      userName: person.name === OWNER_NAME ? USER_NAME : person.name,
      userDisplayName: RP_NAME,
      userID: new TextEncoder().encode(person.id),
      attestationType: 'none',
      excludeCredentials: existing.map((passkey) => ({ id: passkey.credentialId })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    })
    this.hold(options.challenge, { kind: 'register', host, person: person.id })
    return options
  }

  async register(answer: { person: string; host: string; origin: string; response: RegistrationResponseJSON; name: string }): Promise<Passkey> {
    const challenge = this.take(answer.response.response.clientDataJSON, { kind: 'register', host: answer.host, person: answer.person })
    const verified = await verifyRegistrationResponse({
      response: answer.response,
      expectedChallenge: challenge,
      expectedOrigin: answer.origin,
      expectedRPID: answer.host,
      requireUserVerification: false,
    }).catch(() => undefined)
    if (verified?.verified !== true) throw fail('auth.passkeyRefused', {})
    const { credential } = verified.registrationInfo
    const now = this.clock()
    await addPasskey(this.db, {
      credentialId: credential.id,
      person: answer.person,
      publicKey: isoBase64URL.fromBuffer(credential.publicKey),
      counter: credential.counter,
      host: answer.host,
      name: answer.name,
      now,
    })
    this.changed()
    return (await passkeyById(this.db, credential.id))!
  }

  async authenticationOptions(host: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
    byName(host)
    const options = await generateAuthenticationOptions({ rpID: host, userVerification: 'preferred' })
    this.hold(options.challenge, { kind: 'signIn', host, person: null })
    return options
  }

  /** The passkey the answer is of, whoever's it is; refuses one made on another host. */
  async authenticate(answer: { host: string; origin: string; response: AuthenticationResponseJSON }): Promise<Passkey> {
    const challenge = this.take(answer.response.response.clientDataJSON, { kind: 'signIn', host: answer.host, person: null })
    const passkey = await passkeyById(this.db, answer.response.id)
    if (passkey === undefined || passkey.host !== answer.host) throw fail('auth.passkeyUnknown', {})
    const verified = await verifyAuthenticationResponse({
      response: answer.response,
      expectedChallenge: challenge,
      expectedOrigin: answer.origin,
      expectedRPID: answer.host,
      credential: { id: passkey.credentialId, publicKey: isoBase64URL.toBuffer(passkey.publicKey), counter: passkey.counter },
      requireUserVerification: false,
    }).catch(() => undefined)
    if (verified?.verified !== true) throw fail('auth.passkeyRefused', {})
    await passkeyUsed(this.db, passkey.credentialId, verified.authenticationInfo.newCounter, this.clock())
    this.changed()
    return passkey
  }

  private hold(challenge: string, asked: Omit<Pending, 'expires'>): void {
    const now = this.clock().getTime()
    for (const [key, each] of this.pending) if (each.expires <= now) this.pending.delete(key)
    if (this.pending.size >= PENDING_LIMIT) throw fail('auth.passkeySlowDown', {})
    this.pending.set(challenge, { ...asked, expires: now + CHALLENGE_MS })
  }

  /** The challenge the answer names, used once: one not given, of another kind, host or person, or past its time is refused. */
  private take(clientDataJSON: string, { kind, host, person }: Omit<Pending, 'expires'>): string {
    let challenge: string
    try {
      challenge = decodeClientDataJSON(clientDataJSON).challenge
    } catch {
      throw fail('auth.passkeyRefused', {})
    }
    const held = this.pending.get(challenge)
    this.pending.delete(challenge)
    if (held === undefined || held.kind !== kind || held.host !== host || held.person !== person || held.expires <= this.clock().getTime()) throw fail('auth.passkeyRefused', {})
    return challenge
  }
}

/** A page opened by an IP address gets no ceremony: the browser would refuse the RP ID (BTN-1632). */
function byName(host: string): void {
  if (!passkeyHost(host)) throw fail('auth.passkeyByName', {})
}
