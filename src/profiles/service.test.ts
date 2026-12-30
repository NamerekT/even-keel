import type { PGlite } from '@electric-sql/pglite'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shareConfig } from '../account/share.js'
import { NoticeError } from '../notice/notice.js'
import { forgejo } from '../forgejo/adapter.js'
import { openDatabase, Writes } from '../storage/database.js'
import { ADAPTERS } from '../tracker/adapters.js'
import { CredentialsRefused, type TrackerAdapter } from '../tracker/source.js'
import { profileKinds, type ProfileKind, type ProfileSet, type TrackerProfile } from './model.js'
import { Profiles, type ProfilesDeps } from './service.js'
import { readProfiles } from './store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const XYZ = '22222222-2222-4222-8222-222222222222'

/** A token `bad` is refused, `down` gets no answer; any other signs in as `<token>-user`. */
const fake = {
  title: 'Fake',
  variables: ['FAKE_URL', 'FAKE_TOKEN'],
  hostVariables: ['FAKE_URL'],
  help: 'https://fake.example.com/tokens',
  profileName: (values: Record<string, string>) => `Fake · ${values.FAKE_URL}`,
  account: async (values: Record<string, string>) => {
    if (values.FAKE_TOKEN === 'bad') throw new CredentialsRefused('401 Unauthorized')
    if (values.FAKE_TOKEN === 'down') throw new Error('ECONNREFUSED')
    return { login: `${values.FAKE_TOKEN}-user`, name: `Fake · ${values.FAKE_TOKEN}`, expiresAt: null }
  },
  projects: async (_values: Record<string, string>, query: string) => [{ key: 'ABC', name: `Project ${query}` }],
  setup: (env: Record<string, string | undefined>) => {
    const set = ['FAKE_URL', 'FAKE_TOKEN'].filter((name) => env[name])
    if (set.length === 0) return undefined
    if (set.length < 2) throw new Error('FAKE_URL and FAKE_TOKEN go together')
    return { connect: () => Promise.reject(new Error('not here')), issueUrl: () => null }
  },
} as unknown as TrackerAdapter

/** A CI's kind: no projects, so no project runs on it and the sessions never get its values. */
const ciFake: ProfileKind = {
  title: 'CI fake',
  variables: ['CIFAKE_URL', 'CIFAKE_TOKEN'],
  hostVariables: ['CIFAKE_URL'],
  help: 'https://ci.example.com/tokens',
  profileName: (values) => `CI fake · ${values.CIFAKE_URL}`,
  account: async (values) => ({ login: `${values.CIFAKE_TOKEN}-user`, name: 'CI fake', expiresAt: null }),
  complete: (values) => Boolean(values.CIFAKE_URL && values.CIFAKE_TOKEN),
}

const profile = (id: string, token: string, isDefault: boolean): TrackerProfile => ({
  id,
  kind: 'fake',
  name: `Fake ${id}`,
  values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: token },
  isDefault,
  login: null,
  expiresAt: null,
})

describe('Profiles', { timeout: 60_000 }, () => {
  let db: PGlite
  let writes: Writes
  let settingsFile: string
  let changes: ProfileSet[]
  let expired: number
  beforeEach(async () => {
    db = await openDatabase(undefined)
    writes = new Writes((line) => {
      throw new Error(line)
    })
    settingsFile = join(mkdtempSync(join(tmpdir(), 'profiles-')), 'settings.json')
    writeFileSync(settingsFile, JSON.stringify({ model: 'opus', env: { OTHER: 'x' } }))
    changes = []
    expired = 0
    await db.query(
      `insert into projects (id, key, name, repo, branch, tracker_projects, position) values
         ($1, 'ABC', null, 'C:\\repos\\abc', 'main', '{}', 0), ($2, 'XYZ', null, 'C:\\repos\\xyz', 'main', '{}', 1)`,
      [ABC, XYZ],
    )
  })
  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await writes.settled()
    await db.close()
  })

  const make = (set: ProfileSet = { profiles: [], links: {} }, overrides: Partial<ProfilesDeps> = {}) =>
    new Profiles({
      db,
      writes,
      kinds: profileKinds({ fake }, { cifake: ciFake }),
      set,
      projects: () => ({ [ABC]: { key: 'ABC', kind: 'fake' }, [XYZ]: { key: 'XYZ', kind: 'fake' } }),
      settingsFile: () => settingsFile,
      expired: () => expired++,
      timeoutMs: 1000,
      now: () => new Date('2026-10-18T12:00:00Z'),
      log: () => {},
      onChange: (next) => changes.push(next),
      ...overrides,
    })
  const sessionEnv = () => (JSON.parse(readFileSync(settingsFile, 'utf8')) as { env?: Record<string, string> }).env ?? {}
  const codeOf = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      return error instanceof NoticeError ? error.notice.code : (error as Error).message
    }
    return 'resolved'
  }

  describe('check', () => {
    it('checks stored Jira OAuth instead of the fallback MCP token, refreshing when needed', async () => {
      const account = vi.fn(async () => ({ login: 'john@example.com', name: 'Jira', expiresAt: null }))
      const stored: TrackerProfile = { ...profile('jira-profile', 'rest', true), kind: 'jira', values: {
        JIRA_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'john@example.com', JIRA_TOKEN: 'rest', JIRA_MCP_TOKEN: 'old-fallback',
      }, mcpOAuth: { server: 'https://mcp.atlassian.com/v2/mcp', clientId: 'client', tokenEndpoint: 'https://auth.atlassian.com/token',
        redirect: 'http://localhost:4747/api/profiles/oauth/callback', resource: 'https://mcp.atlassian.com/v2/mcp',
        accessToken: 'old', refreshToken: 'refresh', expiresAt: 0 } }
      const request = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/token')) return Response.json({ access_token: 'renewed', token_type: 'Bearer', expires_in: 3600 })
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer renewed')
        const body = JSON.parse(String(init?.body))
        if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
        return Response.json({ jsonrpc: '2.0', id: body.id, result: body.method === 'initialize' ? { protocolVersion: '2025-06-18' }
          : { content: [{ type: 'text', text: JSON.stringify([{ url: stored.values.JIRA_URL }]) }] } })
      })
      vi.stubGlobal('fetch', request)
      const profiles = make({ profiles: [stored], links: {} }, { kinds: { jira: {
        ...ciFake, title: 'Jira', variables: Object.keys(stored.values), hostVariables: ['JIRA_URL'], complete: () => true, account,
      } } })
      await profiles.check({ id: stored.id, kind: 'jira', values: {} })
      expect(account).toHaveBeenCalledWith(expect.not.objectContaining({ JIRA_MCP_TOKEN: expect.anything() }), 1000)
      // The token, then the MCP: initialize, initialized, the site's resources and the grant's person.
      expect(request).toHaveBeenCalledTimes(5)
      expect(profiles.current().profiles[0]!.mcpOAuth?.accessToken).toBe('renewed')
      await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Saved OAuth' })
      expect(profiles.current().profiles[0]).toMatchObject({ name: 'Saved OAuth', values: { JIRA_MCP_TOKEN: 'old-fallback' }, mcpOAuth: { accessToken: 'renewed' } })
      request.mockResolvedValueOnce(Response.json({}, { status: 401 }))
      request.mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }))
      await expect(profiles.check({ id: stored.id, kind: 'jira', values: {} })).rejects.toMatchObject({ notice: { code: 'profiles.oauthReconnect' } })
      expect(profiles.view().profiles[0]!.mcpOAuth?.state).toBe('reconnect')
      await expect(profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Refused edit' })).rejects.toMatchObject({ notice: { code: 'profiles.oauthReconnect' } })
      expect(profiles.current().profiles[0]!.name).toBe('Saved OAuth')
      await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Token fallback', oauth: null })
      expect(account).toHaveBeenLastCalledWith(expect.objectContaining({ JIRA_MCP_TOKEN: 'old-fallback' }), 1000)
      expect(profiles.current().profiles[0]!.mcpOAuth).toBeUndefined()
    })

    describe('the person of the MCP grant (BTN-590)', () => {
      const JOHN = { id: 'account-1', name: 'John Doe' }
      const stored: TrackerProfile = { ...profile('jira-profile', 'rest', true), kind: 'jira', values: {
        JIRA_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'john@example.com', JIRA_TOKEN: 'rest',
      }, mcpOAuth: { server: 'https://mcp.atlassian.com/v2/mcp', clientId: 'client', tokenEndpoint: 'https://auth.atlassian.com/token',
        redirect: 'http://localhost:4747/api/profiles/oauth/callback', resource: 'https://mcp.atlassian.com/v2/mcp',
        accessToken: 'grant', refreshToken: 'refresh', expiresAt: null } }
      /** Atlassian's MCP, its grant given to `grant`; `undefined` — `atlassianUserInfo` fails. */
      const mcp = (grant: { account_id: string; name?: string } | undefined) => vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body))
        if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
        if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } })
        if (body.params.name === 'atlassianUserInfo') {
          return grant === undefined
            ? Response.json({ jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'no such tool' }] } })
            : Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(grant) }] } })
        }
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify([{ url: stored.values.JIRA_URL }]) }] } })
      })
      const jira = (set: ProfileSet, personName?: ProfileKind['personName']) => make(set, { kinds: { jira: {
        ...ciFake, title: 'Jira', variables: Object.keys(stored.values), hostVariables: ['JIRA_URL'], complete: () => true,
        account: async () => ({ login: 'john@example.com', name: 'Jira', expiresAt: null, user: JOHN }),
        ...(personName === undefined ? {} : { personName }),
      } } })

      it('warns on Check and in the profile\'s row when the grant is another person\'s, and lets it be saved', async () => {
        vi.stubGlobal('fetch', mcp({ account_id: 'account-2', name: 'Jane Roe' }))
        const profiles = jira({ profiles: [stored], links: {} })
        const warning = { code: 'profiles.mcpOtherAccount', params: { grant: 'Jane Roe', tracker: 'John Doe' } }
        expect((await profiles.check({ id: stored.id, kind: 'jira', values: {} })).mcpWarning).toMatchObject(warning)
        await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Jira' })
        expect(profiles.current().profiles[0]!.mcpOAuth?.user).toEqual({ id: 'account-2', name: 'Jane Roe' })
        expect(profiles.view().profiles[0]!.mcpOAuth).toMatchObject({ state: 'connected', warning })
        // After a restart the row warns again once the periodic check has named the tracker's person.
        const restarted = jira(profiles.current())
        expect(restarted.view().profiles[0]!.mcpOAuth?.warning).toBeUndefined()
        await restarted.recheck()
        expect(restarted.view().profiles[0]!.mcpOAuth?.warning).toMatchObject(warning)
      })

      it('asks the tracker for the name when the MCP answers the account id alone, on Check, on Save and after a restart (EKR-274)', async () => {
        vi.stubGlobal('fetch', mcp({ account_id: 'account-2' }))
        const personName = vi.fn(async () => 'Jane Roe')
        const profiles = jira({ profiles: [stored], links: {} }, personName)
        const warning = { code: 'profiles.mcpOtherAccount', params: { grant: 'Jane Roe', tracker: 'John Doe' } }
        expect((await profiles.check({ id: stored.id, kind: 'jira', values: {} })).mcpWarning).toMatchObject(warning)
        expect(personName).toHaveBeenCalledWith(expect.objectContaining({ JIRA_TOKEN: 'rest' }), 'account-2', 1000)
        await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Jira' })
        expect(profiles.view().profiles[0]!.mcpOAuth?.warning).toMatchObject(warning)
        // The name is asked once, and again only after a restart.
        expect(personName).toHaveBeenCalledTimes(1)
        const restarted = jira(profiles.current(), personName)
        await restarted.recheck()
        expect(restarted.view().profiles[0]!.mcpOAuth?.warning).toMatchObject(warning)
        expect(personName).toHaveBeenCalledTimes(2)
      })

      it.each<[string, ProfileKind['personName']]>([
        ['the tracker refuses to name the account', async () => { throw new Error('jira: HTTP 403') }],
        ['the tracker shows no name', async () => undefined],
        ['the other account is named like the tracker\'s', async () => 'John Doe'],
      ])('says the grant is another account\'s, without its id, when %s', async (_case, personName) => {
        vi.stubGlobal('fetch', mcp({ account_id: 'account-2' }))
        const profiles = jira({ profiles: [stored], links: {} }, personName)
        const warning = { code: 'profiles.mcpOtherUnnamed', params: { tracker: 'John Doe' } }
        expect((await profiles.check({ id: stored.id, kind: 'jira', values: {} })).mcpWarning).toEqual(expect.objectContaining(warning))
        await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Jira' })
        expect(profiles.view().profiles[0]!.mcpOAuth?.warning).toEqual(expect.objectContaining(warning))
      })

      it.each([
        ['the same person', { account_id: 'account-1', name: 'John Doe' }],
        ['the same person the MCP names by the id alone', { account_id: 'account-1' }],
        ['a person the MCP does not name', undefined],
      ])('stays silent for %s', async (_case, grant) => {
        vi.stubGlobal('fetch', mcp(grant))
        const personName = vi.fn(async () => 'Jane Roe')
        const profiles = jira({ profiles: [stored], links: {} }, personName)
        expect((await profiles.check({ id: stored.id, kind: 'jira', values: {} })).mcpWarning).toBeUndefined()
        await profiles.save({ id: stored.id, kind: 'jira', values: {}, name: 'Jira' })
        expect(profiles.view().profiles[0]!.mcpOAuth).toEqual({ state: 'connected' })
        expect(personName).not.toHaveBeenCalled()
      })
    })

    it('reports a GitLab host as GitLab without an untranslated detail', async () => {
      const profiles = make(undefined, { kinds: profileKinds({ forgejo }) })
      await expect(profiles.check({ kind: 'forgejo', values: { FORGEJO_URL: 'https://gitlab.com', FORGEJO_TOKEN: 'example-token' } }))
        .rejects.toMatchObject({ notice: { code: 'profiles.isGitlab', params: { host: 'gitlab.com' } } })
    })
    it('says whom the values sign in as and what to name the profile', async () => {
      const result = await make().check({ kind: 'fake', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' } })
      expect(result).toEqual({ login: 'abc-user', name: 'Fake · abc', expiresAt: null, duplicate: null })
    })

    it('names the profile already signed in as the same account on the same host', async () => {
      const stored = { ...profile('p1', 'abc', true), login: 'abc-user' }
      const result = await make({ profiles: [stored], links: {} }).check({ kind: 'fake', values: { FAKE_URL: 'https://fake.example.com/', FAKE_TOKEN: 'abc' } })
      expect(result.duplicate).toBe('Fake p1')
    })

    it('tells a refused token from a host that does not answer, and an incomplete set from both', async () => {
      const profiles = make()
      expect(await codeOf(profiles.check({ kind: 'fake', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'bad' } }))).toBe('profiles.refused')
      expect(await codeOf(profiles.check({ kind: 'fake', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'down' } }))).toBe('profiles.unreachable')
      expect(await codeOf(profiles.check({ kind: 'fake', values: { FAKE_URL: 'https://fake.example.com' } }))).toBe('profiles.incomplete')
      expect(await codeOf(profiles.check({ kind: 'nope', values: {} }))).toBe('profiles.unknownKind')
    })

    it('keeps the stored secret of an existing profile when the page leaves it empty', async () => {
      const result = await make({ profiles: [profile('p1', 'abc', true)], links: {} }).check({ id: 'p1', kind: 'fake', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: '' } })
      expect(result.login).toBe('abc-user')
    })
  })

  describe('save', () => {
    it('stores a checked profile as its kind\'s default and hands its values to the sessions', async () => {
      const profiles = make()
      const id = await profiles.save({ kind: 'fake', name: '', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' } })
      await writes.settled()
      const stored = await readProfiles(db)
      expect(stored.profiles).toEqual([{ id, kind: 'fake', name: 'Fake · abc', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' }, isDefault: true, login: 'abc-user', expiresAt: null }])
      expect(sessionEnv()).toEqual({ OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' })
      expect(changes).toHaveLength(1)
      expect(profiles.view().profiles[0]).toMatchObject({ id, check: { state: 'ok', error: null }, projects: ['ABC', 'XYZ'] })
    })

    it('makes a second profile of a kind not default and leaves the sessions\' values alone', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} })
      const id = await profiles.save({ kind: 'fake', name: 'Org', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'org' } })
      expect(profiles.current().profiles.find((each) => each.id === id)).toMatchObject({ name: 'Org', isDefault: false })
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
    })

    it('refuses to save values the tracker refuses', async () => {
      const profiles = make()
      expect(await codeOf(profiles.save({ kind: 'fake', name: '', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'bad' } }))).toBe('profiles.refused')
      expect(profiles.current().profiles).toEqual([])
    })

    it('keeps the host of a profile projects run on, but takes a new token', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: { [ABC]: 'p1' } })
      expect(await codeOf(profiles.save({ id: 'p1', kind: 'fake', name: 'Fake p1', values: { FAKE_URL: 'https://other.example.com', FAKE_TOKEN: '' } }))).toBe('profiles.hostLocked')
      await profiles.save({ id: 'p1', kind: 'fake', name: 'Renamed', values: { FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'new' } })
      expect(profiles.current().profiles[0]).toMatchObject({ name: 'Renamed', values: { FAKE_TOKEN: 'new' }, login: 'new-user' })
    })
  })

  describe('remove', () => {
    it('refuses while projects run on the profile and names them', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: { [XYZ]: 'p2' } })
      let error: unknown
      try {
        profiles.remove('p2')
      } catch (caught) {
        error = caught
      }
      expect((error as NoticeError).notice).toMatchObject({ code: 'profiles.inUse', params: { profile: 'Fake p2', projects: 'XYZ' } })
    })

    it('makes the next profile of the kind default when the default goes, and its values reach the sessions', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} }, { projects: () => ({}) })
      profiles.remove('p1')
      expect(profiles.current().profiles).toEqual([{ ...profile('p2', 'org', true) }])
      expect(sessionEnv()).toMatchObject({ FAKE_TOKEN: 'org' })
      expect(expired).toBe(0)
    })

    it('takes the kind\'s values out of the sessions when its last profile goes', async () => {
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_URL: 'u', FAKE_TOKEN: 't' } }))
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} }, { projects: () => ({}) })
      profiles.remove('p1')
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      expect(expired).toBe(1)
    })
  })

  describe('the start fills the sessions\' settings from the stored defaults (BTN-1167)', () => {
    it('writes a default profile stored before its values reached the sessions', () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} })
      profiles.start()
      profiles.stop()
      expect(sessionEnv()).toEqual({ OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' })
      expect(expired).toBe(0)
    })

    it('keeps a value already there and takes nothing out', () => {
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_TOKEN: 'by-hand', CIFAKE_URL: 'u' } }))
      const ci: TrackerProfile = { ...profile('c1', 'ci', true), kind: 'cifake', values: { CIFAKE_URL: 'https://ci.example.com', CIFAKE_TOKEN: 't' } }
      const profiles = make({ profiles: [profile('p1', 'abc', true), ci], links: {} })
      profiles.start()
      profiles.stop()
      expect(sessionEnv()).toEqual({ OTHER: 'x', FAKE_TOKEN: 'by-hand', FAKE_URL: 'https://fake.example.com', CIFAKE_URL: 'u' })
    })

    it('leaves the file as it is when no kind has a default', () => {
      const before = readFileSync(settingsFile, 'utf8')
      const profiles = make()
      profiles.start()
      profiles.stop()
      expect(readFileSync(settingsFile, 'utf8')).toBe(before)
    })
  })

  it('moves the default and links a project to a profile of its tracker only', async () => {
    const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} })
    profiles.setDefault('p2')
    expect(profiles.current().profiles.map((each) => each.isDefault)).toEqual([false, true])
    expect(sessionEnv()).toMatchObject({ FAKE_TOKEN: 'org' })
    profiles.link(ABC, 'p1')
    expect(profiles.current().links).toEqual({ [ABC]: 'p1' })
    profiles.link(ABC, null)
    expect(profiles.current().links).toEqual({})
    expect(() => profiles.link(ABC, 'missing')).toThrow(NoticeError)
  })

  it('keeps a locked project or feed on the old default when the default moves, the rest follow it (BTN-435)', async () => {
    const FEED = 'feed-1'
    const lines: string[] = []
    const profiles = make(
      { profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} },
      {
        projects: () => ({ [ABC]: { key: 'ABC', kind: 'fake' }, [XYZ]: { key: 'XYZ', kind: 'fake' }, [FEED]: { key: 'ABCF', kind: 'fake', feed: true } }),
        locked: () => [ABC, FEED],
        log: (line) => lines.push(line),
      },
    )
    profiles.setDefault('p2')
    expect(profiles.current()).toMatchObject({ links: { [ABC]: 'p1' }, feeds: { [FEED]: 'p1' } })
    expect(profiles.view().profiles.map((each) => each.projects)).toEqual([['ABC', 'ABCF'], ['XYZ']])
    expect(lines).toEqual(['profiles: ABC, ABCF stay on Fake p1: the chain has started their tasks'])
    await writes.settled()
    expect(await readProfiles(db)).toMatchObject({ links: { [ABC]: 'p1' }, feeds: { [FEED]: 'p1' } })
  })

  it('leaves a locked project linked to another profile as it is when the default moves', async () => {
    const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: { [ABC]: 'p2' } }, { locked: () => [ABC] })
    profiles.setDefault('p2')
    expect(profiles.current().links).toEqual({ [ABC]: 'p2' })
  })

  it("links a feed apart from the projects, and a feed on a profile keeps it from going (BTN-66)", async () => {
    const FEED = 'feed-1'
    const profiles = make(
      { profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} },
      { projects: () => ({ [ABC]: { key: 'ABC', kind: 'fake' }, [FEED]: { key: 'ABCF', kind: 'fake' } }) },
    )
    profiles.link(FEED, 'p2', true)
    expect(profiles.current()).toMatchObject({ links: {}, feeds: { [FEED]: 'p2' } })
    expect(() => profiles.remove('p2')).toThrow(NoticeError)
    profiles.link(FEED, null, true)
    expect(profiles.current().feeds).toEqual({})
  })

  it('sets the chain rules of a profile once its projects take them, and shows them (BTN-66)', async () => {
    const refused: string[] = []
    const profiles = make(
      { profiles: [profile('p1', 'abc', true)], links: {} },
      {
        checkRules: (_set, id, rules) => {
          if (rules.terminal?.includes('Todo')) {
            refused.push(id)
            throw new Error('clash')
          }
        },
      },
    )
    profiles.setRules('p1', { active: [' Open ', ''], terminal: ['Closed'] })
    expect(profiles.current().profiles[0]!.rules).toEqual({ active: ['Open'], terminal: ['Closed'] })
    expect(profiles.view().profiles[0]).toMatchObject({ rules: { active: ['Open'], terminal: ['Closed'] }, projectIds: [ABC, XYZ] })
    expect(() => profiles.setRules('p1', { terminal: ['Todo'] })).toThrow('clash')
    expect(refused).toEqual(['p1'])
    profiles.setRules('p1', {})
    expect(profiles.current().profiles[0]).toEqual(profile('p1', 'abc', true))
    await writes.settled()
    expect((await readProfiles(db)).profiles[0]).toEqual(profile('p1', 'abc', true))
    expect(() => profiles.setRules('missing', {})).toThrow(NoticeError)
  })

  it('a recheck marks a refused profile and the projects that run on it', async () => {
    const profiles = make({ profiles: [profile('p1', 'bad', true), profile('p2', 'abc', false)], links: { [XYZ]: 'p2' } })
    await profiles.recheck()
    expect(profiles.view().profiles.map((each) => each.check.state)).toEqual(['refused', 'ok'])
    expect(profiles.refused(ABC)?.name).toBe('Fake p1')
    expect(profiles.refused(XYZ)).toBeUndefined()
  })

  it('a host that does not answer is no refusal', async () => {
    const profiles = make({ profiles: [profile('p1', 'down', true)], links: {} })
    await profiles.recheck()
    expect(profiles.view().profiles[0]!.check.state).toBe('unreachable')
    expect(profiles.refused(ABC)).toBeUndefined()
  })

  describe('an unreachable profile is checked again soon (BTN-678)', () => {
    /** A tracker that does not answer until `up`; its profile already knows the login, so a check writes nothing. */
    const flaky = () => {
      const state = { up: false, calls: 0 }
      const kind = {
        ...fake,
        account: async () => {
          state.calls++
          if (!state.up) throw new Error('ECONNREFUSED')
          return { login: 'abc-user', name: 'Fake · abc', expiresAt: null }
        },
      } as unknown as TrackerAdapter
      const profiles = make({ profiles: [{ ...profile('p1', 'abc', true), login: 'abc-user' }], links: {} }, {
        kinds: profileKinds({ fake: kind }),
        now: () => new Date(),
      })
      return { state, profiles, check: () => profiles.view().profiles[0]!.check.state }
    }
    const MINUTE = 60_000

    it('a first check after the start that gets no answer is retried in a minute, not at the next round', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      const { state, profiles, check } = flaky()
      profiles.start()
      await vi.advanceTimersByTimeAsync(15_000)
      expect(check()).toBe('unreachable')
      state.up = true
      await vi.advanceTimersByTimeAsync(MINUTE - 1)
      expect(state.calls).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(check()).toBe('ok')
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(state.calls).toBe(2)
      profiles.stop()
    })

    it('retries in 1, 2 and 4 minutes, then leaves the profile to the round', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      const { state, profiles } = flaky()
      profiles.start()
      await vi.advanceTimersByTimeAsync(15_000)
      const calls: number[] = []
      for (let minute = 1; minute <= 14; minute++) {
        await vi.advanceTimersByTimeAsync(MINUTE)
        calls.push(state.calls)
      }
      expect(calls).toEqual([2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4])
      await vi.advanceTimersByTimeAsync(MINUTE)
      expect(state.calls).toBe(5)
      await vi.advanceTimersByTimeAsync(14 * MINUTE)
      expect(state.calls).toBe(5)
      profiles.stop()
    })

    it('a refused profile waits for the round', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      const account = vi.fn(async () => {
        throw new CredentialsRefused('401 Unauthorized')
      })
      const profiles = make({ profiles: [profile('p1', 'bad', true)], links: {} }, { kinds: profileKinds({ fake: { ...fake, account } as unknown as TrackerAdapter }), now: () => new Date() })
      profiles.start()
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(account).toHaveBeenCalledTimes(1)
      profiles.stop()
    })

    it('a link of the profile that answers again rechecks it when unreachable, at most once a minute', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { state, profiles, check } = flaky()
      await profiles.recheck('p1')
      profiles.recheckSoon('p1')
      expect(state.calls).toBe(1)
      vi.setSystemTime(Date.now() + MINUTE)
      state.up = true
      profiles.recheckSoon('p1')
      await vi.waitFor(() => expect(check()).toBe('ok'))
      vi.setSystemTime(Date.now() + 10 * MINUTE)
      profiles.recheckSoon('p1')
      expect(state.calls).toBe(2)
      profiles.recheckSoon('missing')
    })
  })

  describe('a profile kept from sessions started by hand (BTN-1498)', () => {
    it('takes the default\'s values out of the sessions, keeps them out after a restart and puts them back when on', async () => {
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' } }))
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} })
      profiles.setHandSessions('p1', false)
      await writes.settled()
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      expect(expired).toBe(1)
      expect((await readProfiles(db)).profiles[0]!.handSessions).toBe(false)
      expect(profiles.view().profiles[0]!.handSessions).toBe(false)
      const restarted = make(await readProfiles(db))
      restarted.start()
      restarted.stop()
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      restarted.setHandSessions('p1', true)
      expect(restarted.current().profiles[0]!.handSessions).toBeUndefined()
      expect(sessionEnv()).toEqual({ OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' })
      expect(() => restarted.setHandSessions('missing', false)).toThrow(NoticeError)
    })

    it('decides at the start: the values written before go, a value set by hand stays', () => {
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'by-hand' } }))
      const profiles = make({ profiles: [{ ...profile('p1', 'abc', true), handSessions: false }], links: {} })
      profiles.start()
      profiles.stop()
      expect(sessionEnv()).toEqual({ OTHER: 'x', FAKE_TOKEN: 'by-hand' })
      expect(expired).toBe(1)
    })

    it('carries the change into an account folder at once, with no launch there, both ways (BTN-1845)', () => {
      const root = dirname(settingsFile)
      const folder = join(root, 'jane.roe')
      const global = { dir: root, config: join(root, '.claude.json') }
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' } }))
      shareConfig(global, folder)
      let shares = 0
      const folderEnv = () => (JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8')) as { env?: Record<string, string> }).env ?? {}
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} }, { shared: () => { shares++; shareConfig(global, folder) } })
      profiles.setHandSessions('p1', false)
      expect(folderEnv()).toEqual({ OTHER: 'x' })
      profiles.setHandSessions('p1', true)
      expect(folderEnv()).toEqual({ OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' })
      profiles.setHandSessions('p1', true)
      expect(shares).toBe(2)
    })

    it('carries what the start took out into the account folders too (BTN-1845)', () => {
      writeFileSync(settingsFile, JSON.stringify({ env: { OTHER: 'x', FAKE_URL: 'https://fake.example.com', FAKE_TOKEN: 'abc' } }))
      let shares = 0
      const profiles = make({ profiles: [{ ...profile('p1', 'abc', true), handSessions: false }], links: {} }, { shared: () => shares++ })
      profiles.start()
      profiles.stop()
      expect(shares).toBe(1)
      profiles.start()
      profiles.stop()
      expect(shares).toBe(1)
    })

    it('matters only for the default: a profile kept back writes nothing until it becomes the default, then clears its kind', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true), profile('p2', 'org', false)], links: {} }, { projects: () => ({}) })
      profiles.setHandSessions('p2', false)
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      profiles.start()
      profiles.stop()
      expect(sessionEnv()).toMatchObject({ FAKE_TOKEN: 'abc' })
      profiles.setDefault('p2')
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      await profiles.save({ id: 'p2', kind: 'fake', name: 'Renamed', values: {} })
      expect(profiles.current().profiles[1]).toMatchObject({ name: 'Renamed', handSessions: false })
      expect(sessionEnv()).toEqual({ OTHER: 'x' })
      profiles.remove('p2')
      expect(sessionEnv()).toMatchObject({ FAKE_TOKEN: 'abc' })
    })
  })

  describe('a turned-off profile (BTN-830)', () => {
    it('is stored and shown off, its host is not checked, and it names the projects on it', async () => {
      const account = vi.fn(fake.account as ProfileKind['account'])
      const profiles = make({ profiles: [profile('p1', 'bad', true), profile('p2', 'abc', false)], links: { [XYZ]: 'p2' } }, {
        kinds: profileKinds({ fake: { ...fake, account } as unknown as TrackerAdapter }),
      })
      await profiles.recheck()
      expect(profiles.refused(ABC)?.id).toBe('p1')
      account.mockClear()
      profiles.setDisabled('p1', true)
      await writes.settled()
      expect((await readProfiles(db)).profiles[0]!.disabled).toBe(true)
      expect(changes.at(-1)!.profiles[0]!.disabled).toBe(true)
      expect(profiles.view().profiles.map((each) => [each.disabled, each.check.state])).toEqual([[true, 'unchecked'], [false, 'ok']])
      expect(profiles.refused(ABC)).toBeUndefined()
      expect(profiles.disabledFor(ABC)?.id).toBe('p1')
      expect(profiles.disabledFor(XYZ)).toBeUndefined()
      await profiles.recheck()
      profiles.recheckSoon('p1')
      expect(account.mock.calls.map(([values]) => values.FAKE_TOKEN)).toEqual(['abc'])
      expect(await codeOf(profiles.projects('p1', ''))).toBe('profiles.disabled')
    })

    it('keeps being off across a save, and turning it on checks it again', async () => {
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} })
      profiles.setDisabled('p1', true)
      await profiles.save({ id: 'p1', kind: 'fake', name: 'Renamed', values: {} })
      expect(profiles.current().profiles[0]!.disabled).toBe(true)
      profiles.start()
      profiles.setDisabled('p1', false)
      expect(profiles.current().profiles[0]!.disabled).toBeUndefined()
      await vi.waitFor(() => expect(profiles.view().profiles[0]!.check.state).toBe('ok'))
      profiles.stop()
      expect(() => profiles.setDisabled('missing', true)).toThrow(NoticeError)
    })

    it('is refused while a chain runs on a project or a feed of it, paused or not', () => {
      const asked: string[][] = []
      const profiles = make({ profiles: [profile('p1', 'abc', true)], links: {} }, {
        chains: (projects) => {
          asked.push([...projects])
          return projects.includes(XYZ) ? [{ id: XYZ, label: 'XYZ' }] : []
        },
      })
      let code = ''
      try {
        profiles.setDisabled('p1', true)
      } catch (error) {
        code = (error as NoticeError).notice.code
        expect((error as NoticeError).notice.params).toEqual({ profile: 'Fake p1', chains: 'XYZ', projects: XYZ })
      }
      expect(code).toBe('profiles.chainsRunning')
      expect(asked).toEqual([[ABC, XYZ]])
      expect(profiles.current().profiles[0]!.disabled).toBeUndefined()
      profiles.setDisabled('p1', false)
      expect(changes).toEqual([])
    })
  })

  it('shows secrets as set only, and the kinds a profile can be made for', () => {
    const view = make({ profiles: [profile('p1', 'abc', true)], links: {} }).view()
    expect(view.profiles[0]!.fields).toEqual([
      { name: 'FAKE_URL', secret: false, set: true, value: 'https://fake.example.com' },
      { name: 'FAKE_TOKEN', secret: true, set: true, value: null },
    ])
    expect(view.kinds).toEqual([
      { kind: 'fake', title: 'Fake', tracker: true, fields: [{ name: 'FAKE_URL', secret: false }, { name: 'FAKE_TOKEN', secret: true }], hostVariables: ['FAKE_URL'], alternatives: [], help: 'https://fake.example.com/tokens' },
      { kind: 'cifake', title: 'CI fake', tracker: false, fields: [{ name: 'CIFAKE_URL', secret: false }, { name: 'CIFAKE_TOKEN', secret: true }], hostVariables: ['CIFAKE_URL'], alternatives: [], help: 'https://ci.example.com/tokens' },
    ])
  })

  it('offers MCP OAuth only for Jira; Linear, GitHub and GitLab share the tracker token with MCP (BTN-604)', () => {
    const kinds = make(undefined, { kinds: profileKinds(ADAPTERS) }).view().kinds
    const mcp = Object.fromEntries(kinds.map((each) => [each.kind, each.mcpOAuth ? 'oauth' : each.mcpShared ? 'shared' : 'none']))
    expect(mcp).toMatchObject({ jira: 'oauth', linear: 'shared', github: 'shared', gitlab: 'shared', huly: 'none' })
  })

  it("marks GitLab's address optional, GitLab.com when blank, and no other kind's (EKR-123)", () => {
    const kinds = make(undefined, { kinds: profileKinds(ADAPTERS) }).view().kinds
    const optional = kinds.flatMap((each) => each.fields.filter((field) => field.optional === true).map((field) => `${each.kind}.${field.name}`))
    expect(optional).toEqual(['gitlab.GITLAB_URL'])
  })

  it('lists the projects a profile sees', async () => {
    expect(await make({ profiles: [profile('p1', 'abc', true)], links: {} }).projects('p1', 'x')).toEqual([{ key: 'ABC', name: 'Project x' }])
  })

  it('a CI\'s profile: no project runs on it, its values stay out of the sessions, it shows the CIs that take it', async () => {
    const profiles = make(undefined, { ci: () => [{ project: 'ABC', remote: 'origin' }] })
    const id = await profiles.save({ kind: 'cifake', name: '', values: { CIFAKE_URL: 'https://ci.example.com', CIFAKE_TOKEN: 'abc' } })
    expect(profiles.current().profiles[0]).toMatchObject({ id, kind: 'cifake', isDefault: true, login: 'abc-user' })
    expect(sessionEnv()).toEqual({ OTHER: 'x' })
    expect(profiles.view().profiles[0]).toMatchObject({ projects: [], ci: [{ project: 'ABC', remote: 'origin' }] })
    expect(await codeOf(profiles.projects(id, ''))).toBe('profiles.unknownKind')
    expect(() => profiles.link(ABC, id)).toThrow(NoticeError)
    profiles.remove(id)
    expect(profiles.current().profiles).toEqual([])
  })
})
