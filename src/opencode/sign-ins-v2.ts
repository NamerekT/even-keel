import { randomUUID } from 'node:crypto'
import { credentialTable, forgetCredentials, type Credential } from './credentials-v2.js'
import { consoleKey, databaseFile, keyVendor, mirrorKey, readAuth } from './home.js'

/** Runs `opencode auth <args>` in the account's folder with `input` on its stdin. */
export type AuthCommand = (args: string[], input?: string) => Promise<unknown>

/** The sign-ins `opencode auth login` of OpenCode 2 ends without a terminal; the names are the page's (`LOGIN_METHODS`). */
export const LOGIN_METHODS_V2: Readonly<Record<string, readonly string[]>> = {
  chatgpt: ['openai', '--method', 'chatgpt-headless'],
  copilot: ['github-copilot', '--method', 'device', '--answer', 'deploymentType=github.com'],
}

function held(dir: string): Credential[] {
  return credentialTable(databaseFile(dir))?.credentials ?? []
}

/**
 * A key OpenCode 2 imports, then the provider's old credentials signed out, which makes the new one active: in this
 * order a failure leaves the account the key it had. A key left over by one is dropped by the next replacement.
 */
export async function replaceTableKey(dir: string, key: string, auth: AuthCommand): Promise<void> {
  const provider = consoleKey(readAuth(dir))?.provider ?? keyVendor(key)
  const old = held(dir).filter((credential) => credential.provider === provider)
  const id = `cred_${randomUUID().replaceAll('-', '')}`
  const entry = { id, integrationID: provider, label: 'API key', active: true, value: { type: 'key', key } }
  try {
    await auth(['import'], JSON.stringify([entry]))
  } catch (error) {
    throw new Error(withoutKey((error as Error).message, key))
  }
  forgetCredentials(databaseFile(dir))
  if (!held(dir).some((credential) => credential.id === id)) throw new Error('the imported key is not in the credential table')
  await signOut(dir, old, auth)
  mirrorKey(dir, key, provider)
}

/** The import's error may quote the entry it refused; one cut to its last characters may begin inside the key. */
function withoutKey(message: string, key: string): string {
  const cleaned = message.replaceAll(key, '***')
  return cleaned.includes(key.slice(-8)) ? 'opencode auth import refused the key' : cleaned
}

/** Signs the credentials out one by one; OpenCode makes the newest one left of a provider its active one. */
export async function signOut(dir: string, credentials: Credential[], auth: AuthCommand): Promise<void> {
  try {
    for (const { provider, id } of credentials) await auth(['logout', provider, id])
  } finally {
    forgetCredentials(databaseFile(dir))
  }
  const gone = new Set(credentials.map(({ id }) => id))
  const left = held(dir).filter(({ id }) => gone.has(id))
  if (left.length > 0) throw new Error(`still signed in to ${left.map(({ provider }) => provider).join(', ')}`)
}

/** What the sign-in begun at `since` brought; what the move to OpenCode 2 took from `auth.json` meanwhile is not it. */
export function signedInSince(dir: string, since: number): Credential[] {
  const table = credentialTable(databaseFile(dir))
  return table === undefined ? [] : table.credentials.filter(({ createdAt }) => createdAt >= since && createdAt > table.movedAt)
}
