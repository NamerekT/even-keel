import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountStatus } from './model.js'
import { copySignIn, identityOf, otherSignIn, putBackSignIn } from './sign-in-check.js'

const status = (email: string | null, account?: string): AccountStatus => ({
  loggedIn: true, authMethod: 'claude.ai', email, orgName: null, subscriptionType: 'max', ...(account !== undefined && { account }),
})

describe('identityOf', () => {
  it('takes the status e-mail, else the ledger one, and no key standing in for an e-mail', () => {
    expect(identityOf(status('john@example.com'), 'jane@example.com')).toEqual({ email: 'john@example.com' })
    expect(identityOf({ ...status(null), loggedIn: false }, 'jane@example.com')).toEqual({ email: 'jane@example.com' })
    expect(identityOf(status('work'), 'work')).toBeUndefined()
    expect(identityOf(null, null)).toBeUndefined()
  })

  it('keeps the account a Copilot status names', () => {
    expect(identityOf(status(null, '1234'), null)).toEqual({ email: null, account: '1234' })
  })
})

describe('otherSignIn', () => {
  it('refuses another e-mail and names both', () => {
    expect(otherSignIn({ email: 'john@example.com' }, status('jane@example.com'))).toEqual({
      code: 'account.otherSignIn', params: { expected: 'john@example.com', got: 'jane@example.com' },
    })
  })

  it('lets the same e-mail in whatever its case', () => {
    expect(otherSignIn({ email: 'John@Example.com' }, status('john@example.com'))).toBeUndefined()
  })

  it('compares accounts where both sides name one', () => {
    expect(otherSignIn({ email: null, account: '1' }, status(null, '2'))?.code).toBe('account.otherSignIn')
    expect(otherSignIn({ email: 'john@example.com', account: '1' }, status('jane@example.com', '1'))).toBeUndefined()
  })

  it('lets in a sign-in with no identity to compare', () => {
    expect(otherSignIn({ email: 'john@example.com' }, status(null))).toBeUndefined()
    expect(otherSignIn({ email: 'john@example.com' }, status('work'))).toBeUndefined()
  })
})

describe('copySignIn and putBackSignIn', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-sign-in-copy-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('puts back the files and the one key, leaving the rest of the JSON file as it is now', () => {
    const credentials = join(dir, '.credentials.json')
    const config = join(dir, '.claude.json')
    writeFileSync(credentials, '{"old":true}')
    writeFileSync(config, JSON.stringify({ oauthAccount: { emailAddress: 'john@example.com' }, projects: { a: 1 } }))
    const copy = copySignIn([credentials], [{ file: config, key: 'oauthAccount' }])
    writeFileSync(credentials, '{"new":true}')
    writeFileSync(config, JSON.stringify({ oauthAccount: { emailAddress: 'jane@example.com' }, projects: { a: 2 } }))
    putBackSignIn(copy)
    expect(readFileSync(credentials, 'utf8')).toBe('{"old":true}')
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ oauthAccount: { emailAddress: 'john@example.com' }, projects: { a: 2 } })
  })

  it('removes a file and drops a key there were none of', () => {
    const auth = join(dir, 'auth.json')
    const config = join(dir, '.claude.json')
    writeFileSync(config, JSON.stringify({ projects: {} }))
    const copy = copySignIn([auth], [{ file: config, key: 'oauthAccount' }])
    writeFileSync(auth, '{"tokens":{}}')
    writeFileSync(config, JSON.stringify({ projects: {}, oauthAccount: { emailAddress: 'jane@example.com' } }))
    putBackSignIn(copy)
    expect(existsSync(auth)).toBe(false)
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ projects: {} })
  })

  it('leaves an unreadable JSON file alone', () => {
    const config = join(dir, '.claude.json')
    writeFileSync(config, JSON.stringify({ oauthAccount: { emailAddress: 'john@example.com' } }))
    const copy = copySignIn([], [{ file: config, key: 'oauthAccount' }])
    writeFileSync(config, '{broken')
    putBackSignIn(copy)
    expect(readFileSync(config, 'utf8')).toBe('{broken')
  })
})
