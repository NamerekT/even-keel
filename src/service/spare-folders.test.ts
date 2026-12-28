import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountHomes } from '../account/homes.js'
import type { AccountEntry } from '../account/model.js'
import { parse } from '../config.fixture.js'
import { AccountIdentities } from '../limits/identity.js'
import { withSpare, type SpareContext } from './spare-folders.js'

const TOKEN = 'sk-ant-oat01-FAKE0000000000000000000000000000-example'
const NOW = new Date('2026-11-15T12:00:00.000Z')
const EMAIL = 'john.doe@example.com'

describe('withSpare (BTN-2695)', () => {
  let root: string
  let homes: AccountHomes
  let ctx: SpareContext
  let entries: AccountEntry[]

  const signedIn = { loggedIn: true, authMethod: 'claude.ai' }
  const spare = () => withSpare(ctx, entries, new AccountIdentities()).filter((entry) => entry.spare === true).map((entry) => entry.key)

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'even-keel-spare-'))
    const global = join(root, 'global')
    mkdirSync(global, { recursive: true })
    writeFileSync(join(global, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'uuid', organizationUuid: 'org-1', emailAddress: EMAIL } }))
    homes = new AccountHomes(
      { CLAUDE_CONFIG_DIR: global, CODEX_HOME: join(root, 'no-codex') },
      join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'),
      { keys: new Set(['global']), save: async () => {} },
    )
    const token = homes.addLongToken('token', TOKEN, NOW, { sameAs: 'global', account: { account: 'uuid', email: EMAIL, org: 'org-1' } })
    entries = [
      { key: 'global', agent: 'claude', global: true, needsLogin: false, status: signedIn },
      { key: token.key, agent: 'claude', global: false, needsLogin: false, status: { loggedIn: true, authMethod: 'oauth_token' }, longToken: { until: null } },
    ] as AccountEntry[]
    ctx = {
      planFirst: true,
      homes,
      account: {
        shownEmailOf: () => null,
        longToken: (key) => {
          const home = homes.find(key)
          return home === undefined ? undefined : (homes.longTokenOf(home) ?? undefined)
        },
        accountOf: () => undefined,
        worksIn: () => undefined,
        signInBroken: () => false,
      },
      brief: {
        accounts: () => ({ global: { agent: 'claude', account: 'uuid', email: EMAIL } }),
        links: () => ({}),
        keySalt: () => undefined,
        levelsOf: () => ({}),
      },
      configStore: { current: parse({ projects: {} }) },
    }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('marks the token folder beside the shared one Even Keel runs in', () => {
    expect(spare()).toEqual(['token'])
  })

  it('marks none on the hub, which runs the folder its config names', () => {
    ctx.planFirst = undefined
    expect(spare()).toEqual([])
  })

  it('marks none while the shared folder is signed out or on a key', () => {
    entries[0] = { ...entries[0]!, needsLogin: true }
    expect(spare()).toEqual([])
    entries[0] = { ...entries[0]!, needsLogin: false, status: { loggedIn: true, authMethod: 'api_key' } } as AccountEntry
    expect(spare()).toEqual([])
  })

  it('marks none when the token folder is signed out', () => {
    entries[1] = { ...entries[1]!, needsLogin: true }
    expect(spare()).toEqual([])
  })
})
