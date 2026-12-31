import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { ClaudeAccount } from './identity.js'
import { tokenLimitsFolder, type TokenLimitsFolders } from './token-folder.js'

const JOHN: ClaudeAccount = { account: 'uuid-john', email: 'john@example.com', org: 'org-john' }
const JANE: ClaudeAccount = { account: 'uuid-jane', email: 'jane@example.com', org: 'org-jane' }

const home = (key: string, agent = 'claude'): AccountHome => ({ key, dir: `/home/john/.claude-accounts/${key}`, global: key === 'global', agent })

function folders(signed: Record<string, ClaudeAccount | undefined>, patch: Partial<TokenLimitsFolders> = {}): TokenLimitsFolders {
  return {
    homes: () => ['global', 'work', 'token'].map((key) => home(key)),
    signed: (each) => signed[each.key],
    onToken: (key) => key === 'token',
    apiKey: () => false,
    needsLogin: () => false,
    ...patch,
  }
}

const tie = { sameAs: 'global', account: JOHN }

describe('tokenLimitsFolder (BTN-2722)', () => {
  it('takes the picked folder while it is signed in to the account of the token', () => {
    expect(tokenLimitsFolder(folders({ global: JOHN, work: JOHN }), tie)).toBe('global')
  })

  it('leaves a picked folder now signed in to another account for a folder of the account of the token', () => {
    expect(tokenLimitsFolder(folders({ global: JANE, work: JOHN }), tie)).toBe('work')
  })

  it('names no folder when none is signed in to the account of the token', () => {
    expect(tokenLimitsFolder(folders({ global: JANE, work: JANE }), tie)).toBeUndefined()
  })

  it('counts another organization of the same person as another account', () => {
    expect(tokenLimitsFolder(folders({ global: { ...JOHN, org: 'org-team' } }), tie)).toBeUndefined()
  })

  it('takes no folder that shows no limits of the account: on a token, on a key, signed out or of another agent', () => {
    const signed = { global: JANE, work: JOHN, token: JOHN }
    expect(tokenLimitsFolder(folders(signed, { onToken: (key) => key !== 'global' }), tie)).toBeUndefined()
    expect(tokenLimitsFolder(folders(signed, { apiKey: (key) => key === 'work' }), tie)).toBeUndefined()
    expect(tokenLimitsFolder(folders(signed, { needsLogin: (key) => key === 'work' }), tie)).toBeUndefined()
    expect(tokenLimitsFolder(folders(signed, { homes: () => [home('global'), home('work', 'codex'), home('token')] }), tie)).toBeUndefined()
  })

  it('keeps the picked folder while either side does not tell its account', () => {
    expect(tokenLimitsFolder(folders({ global: JANE }), { sameAs: 'global' })).toBe('global')
    expect(tokenLimitsFolder(folders({ work: JOHN }), tie)).toBe('global')
  })

  it('names no folder when none was picked, or the picked one is gone or on a token itself', () => {
    expect(tokenLimitsFolder(folders({ work: JOHN }), { account: JOHN })).toBeUndefined()
    expect(tokenLimitsFolder(folders({ work: JOHN }), { sameAs: 'gone', account: JOHN })).toBeUndefined()
    expect(tokenLimitsFolder(folders({ work: JOHN }), { sameAs: 'token', account: JOHN })).toBeUndefined()
  })
})
