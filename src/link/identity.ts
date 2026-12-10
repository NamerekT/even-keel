import { newKeySalt } from '../account/key-print.js'
import { newRunKeySecret } from '../secret-requests/run-key.js'
import type { Queryable } from '../storage/database.js'
import { setStateValue, stateValue } from '../storage/service-state.js'
import { createCertificate, type HubCertificate } from './cert.js'

const isCertificate = (value: unknown): value is HubCertificate => {
  if (typeof value !== 'object' || value === null) return false
  const { cert, key, fingerprint } = value as Record<string, unknown>
  return typeof cert === 'string' && typeof key === 'string' && typeof fingerprint === 'string'
}

/**
 * The hub's certificate and key for machines, made at the first call and kept in the state database
 * (`machines.certificate`): every connection token pins it, so a new one would turn every machine away.
 */
export async function hubIdentity(db: Queryable): Promise<HubCertificate> {
  const kept = await stateValue(db, 'machines.certificate')
  if (isCertificate(kept)) return kept
  const made = createCertificate()
  await setStateValue(db, 'machines.certificate', made)
  return made
}

/**
 * The salt of the hub's fingerprints of account keys (`keyPrint`, EKR-159), made at the first call and kept in the state
 * database (`machines.keySalt`): a new one would leave the machines comparing old prints until the next brief.
 */
export async function hubKeySalt(db: Queryable): Promise<string> {
  const kept = await stateValue(db, 'machines.keySalt')
  if (typeof kept === 'string' && kept !== '') return kept
  const made = newKeySalt()
  await setStateValue(db, 'machines.keySalt', made)
  return made
}

/**
 * The secret the sessions' launch keys are signed with (`mintRunKey`, BTN-2077), made at the first call and kept in the
 * state database (`secrets.runKey`): a new one would leave every running session's key unknown.
 */
export async function hubRunKey(db: Queryable): Promise<string> {
  const kept = await stateValue(db, 'secrets.runKey')
  if (typeof kept === 'string' && kept !== '') return kept
  const made = newRunKeySecret()
  await setStateValue(db, 'secrets.runKey', made)
  return made
}
