import { readFileSync, rmSync } from 'node:fs'
import { notice, type Notice } from '../notice/notice.js'
import { writeAtomic } from '../storage/atomic.js'
import type { AccountStatus } from './model.js'

/**
 * Whose a folder is before it signs in again (EKR-183): its e-mail, and the account its status names where the agent
 * gives one (Copilot's GitHub user id). An e-mail without `@` is a key folder's key standing in for one: no identity.
 */
export interface SignInIdentity {
  email: string | null
  account?: string
}

export function identityOf(status: AccountStatus | null, lastEmail: string | null): SignInIdentity | undefined {
  const email = [status?.email, lastEmail].find((each) => each != null && each.includes('@')) ?? null
  const account = status?.account
  if (email === null && account === undefined) return undefined
  return { email, ...(account !== undefined && { account }) }
}

/**
 * The refusal of a sign-in that went through as another account than the folder's, or `undefined` when it is the same
 * one or either side has no identity to compare.
 */
export function otherSignIn(expected: SignInIdentity, status: AccountStatus): Notice | undefined {
  const got = identityOf(status, null)
  if (got === undefined) return undefined
  if (expected.account !== undefined && got.account !== undefined) {
    if (expected.account === got.account) return undefined
  } else if (expected.email === null || got.email === null || expected.email.toLowerCase() === got.email.toLowerCase()) {
    return undefined
  }
  const shown = (identity: SignInIdentity) => identity.email ?? identity.account ?? ''
  return notice('account.otherSignIn', { expected: shown(expected), got: shown(got) })
}

/**
 * What tells a folder's account from another: the agent's own id of it where the folder's files name one (claude.ai's
 * `accountUuid`), the organization or ChatGPT workspace signed in to, and the e-mail.
 */
export interface AccountMark {
  email: string | null
  id?: string
  org?: string
}

/**
 * Whether a sign-in is of the account a folder is (BTN-2567): by the id when both name one, else by the e-mail; another
 * organization of the same person is another account, with limits of its own.
 */
export function sameAccountMark(folder: AccountMark, signed: AccountMark): boolean {
  if (folder.org !== undefined && signed.org !== undefined && folder.org !== signed.org) return false
  if (folder.id !== undefined && signed.id !== undefined) return folder.id === signed.id
  return folder.email !== null && folder.email.includes('@') && folder.email.toLowerCase() === signed.email?.toLowerCase()
}

/** A sign-in file as it was: its text, `undefined` — there was none. */
interface FileCopy {
  file: string
  text: string | undefined
}

/** One key of a JSON file the CLI keeps much else in (`oauthAccount` of Claude's `.claude.json`); `undefined` — absent. */
interface KeyCopy {
  file: string
  key: string
  value: unknown
}

/** What the CLI writes when it signs a folder in, as it was before (`AccountHomes.copySignIn`). */
export interface SignInCopy {
  files: FileCopy[]
  keys: KeyCopy[]
}

export function copySignIn(files: string[], keys: { file: string; key: string }[]): SignInCopy {
  return {
    files: files.map((file) => ({ file, text: readText(file) })),
    keys: keys.map(({ file, key }) => ({ file, key, value: readJson(file)?.[key] })),
  }
}

/** Writes the copy back: a file there was none of is removed, a key there was none of is dropped. */
export function putBackSignIn(copy: SignInCopy): void {
  for (const { file, text } of copy.files) {
    if (text === undefined) rmSync(file, { force: true })
    else writeAtomic(file, text, 0o600)
  }
  for (const { file, key, value } of copy.keys) {
    const body = readJson(file)
    // A file the CLI left unreadable is not overwritten with the one key.
    if (body === undefined && (value === undefined || readText(file) !== undefined)) continue
    const { [key]: _now, ...rest } = body ?? {}
    writeAtomic(file, JSON.stringify(value === undefined ? rest : { ...rest, [key]: value }, null, 2))
  }
}

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

function readJson(file: string): Record<string, unknown> | undefined {
  const text = readText(file)
  if (text === undefined) return undefined
  try {
    const body: unknown = JSON.parse(text)
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
