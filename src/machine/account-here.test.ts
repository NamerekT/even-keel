import { describe, expect, it } from 'vitest'
import { accountsHere, briefAccounts, folderHere, freeMissing, spareFolders, type FolderHere } from './account-here.js'

const CLAUDE_ACCOUNT = { agent: 'claude', account: 'account-1', email: 'john.doe@example.com' }

describe('briefAccounts', () => {
  it('names a Claude folder by its sign-in or its token, another agent by its e-mail, and leaves out one of nobody known', () => {
    const folders: FolderHere[] = [
      { key: 'main', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' },
      { key: 'token', agent: 'claude', token: 'account-2', email: null },
      { key: 'codex', agent: 'codex', email: 'john.doe@example.com' },
      { key: 'blank', agent: 'opencode', email: null },
    ]
    expect(briefAccounts(folders)).toEqual({
      main: { agent: 'claude', account: 'account-1', email: 'john.doe@example.com' },
      token: { agent: 'claude', account: 'account-2', email: null },
      codex: { agent: 'codex', email: 'john.doe@example.com' },
    })
  })

  it("names a folder of a key by its fingerprint (EKR-159)", () => {
    const folders: FolderHere[] = [{ key: 'copilot', agent: 'copilot', email: null, keyPrint: 'print-1' }]
    expect(briefAccounts(folders)).toEqual({ copilot: { agent: 'copilot', email: null, keyPrint: 'print-1' } })
  })
})

describe('folderHere', () => {
  it('keeps the key when the hub told nothing of the folder and one of that name is here', () => {
    expect(folderHere(undefined, 'main', [{ key: 'main', agent: 'claude', email: null }])).toBe('main')
  })

  it('finds none when the hub told nothing of the folder and none of that name is here', () => {
    const folders: FolderHere[] = [{ key: 'other', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' }]
    expect(folderHere(undefined, 'main', folders)).toBeNull()
  })

  it('takes the folder of the same name when it is of the same account', () => {
    const folders: FolderHere[] = [
      { key: 'other', agent: 'claude', signed: 'account-1', email: null },
      { key: 'main', agent: 'claude', token: 'account-1', email: null },
    ]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders)).toBe('main')
  })

  it('takes a full sign-in of the account under another name before a long token of it', () => {
    const folders: FolderHere[] = [
      { key: 'token', agent: 'claude', token: 'account-1', email: null },
      { key: 'main-2', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' },
    ]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders)).toBe('main-2')
  })

  it('takes a long token said to be of the account when no full sign-in of it is here', () => {
    const folders: FolderHere[] = [{ key: 'token', agent: 'claude', token: 'account-1', email: null }]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders)).toBe('token')
  })

  it('takes a working long token before a folder whose sign-in is broken, and goes back once it works (EKR-267)', () => {
    const folders = (broken: boolean): FolderHere[] => [
      { key: 'main', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com', ...(broken && { broken: true as const }) },
      { key: 'token', agent: 'claude', token: 'account-1', email: null },
    ]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders(true))).toBe('token')
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders(false))).toBe('main')
  })

  it('keeps the usual order when no folder of the account works (EKR-267)', () => {
    const folders: FolderHere[] = [
      { key: 'token', agent: 'claude', token: 'account-1', email: null, broken: true },
      { key: 'main', agent: 'claude', signed: 'account-1', email: null, broken: true },
    ]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders)).toBe('main')
  })

  it('prefers a working folder of a key, a cloud and an e-mail too (EKR-267)', () => {
    const pair = (fields: Omit<FolderHere, 'key'>): FolderHere[] => [{ ...fields, key: 'main', broken: true }, { ...fields, key: 'spare' }]
    expect(folderHere({ agent: 'claude', email: null, keyPrint: 'print-1' }, 'main', pair({ agent: 'claude', email: null, keyPrint: 'print-1' }))).toBe('spare')
    const mark = 'bedrock:123456789012:eu-west-1'
    expect(folderHere({ agent: 'claude', email: null, cloudAccount: mark }, 'main', pair({ agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: mark }))).toBe('spare')
    expect(folderHere({ agent: 'codex', email: 'john.doe@example.com' }, 'main', pair({ agent: 'codex', email: 'john.doe@example.com' }))).toBe('spare')
  })

  it('keeps a folder linked by hand even with its sign-in broken (EKR-267)', () => {
    const folders: FolderHere[] = [
      { key: 'linked', agent: 'claude', signed: 'account-1', email: null, broken: true },
      { key: 'token', agent: 'claude', token: 'account-1', email: null },
    ]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders, 'linked')).toBe('linked')
  })

  it('refuses a folder of the same name signed in as another account', () => {
    const folders: FolderHere[] = [{ key: 'main', agent: 'claude', signed: 'account-2', email: 'jane.doe@example.com' }]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders)).toBeNull()
  })

  it('matches another agent by its e-mail, whatever the case', () => {
    const folders: FolderHere[] = [
      { key: 'codex', agent: 'codex', email: 'jane.doe@example.com' },
      { key: 'codex-2', agent: 'codex', email: 'John.Doe@example.com' },
      { key: 'claude', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' },
    ]
    expect(folderHere({ agent: 'codex', email: 'john.doe@example.com' }, 'codex', folders)).toBe('codex-2')
  })

  it('keeps the key when the hub knows no e-mail and no account of the folder and one of that name and agent is here', () => {
    expect(folderHere({ agent: 'opencode', email: null }, 'opencode', [{ key: 'opencode', agent: 'opencode', email: null }])).toBe('opencode')
  })

  it('finds none when the hub knows nothing of the folder and the one of that name here is of another agent', () => {
    expect(folderHere({ agent: 'opencode', email: null }, 'opencode', [{ key: 'opencode', agent: 'codex', email: null }])).toBeNull()
  })

  describe("by the key's fingerprint (EKR-159)", () => {
    const COPILOT = { agent: 'copilot', email: null, keyPrint: 'print-1' }

    it('finds the folder of another name holding the same key', () => {
      const folders: FolderHere[] = [
        { key: 'copilot-2', agent: 'copilot', email: null, keyPrint: 'print-2' },
        { key: 'work', agent: 'copilot', email: null, keyPrint: 'print-1' },
      ]
      expect(folderHere(COPILOT, 'copilot', folders)).toBe('work')
    })

    it('takes the folder of the same name first among those of the key', () => {
      const folders: FolderHere[] = [
        { key: 'work', agent: 'copilot', email: null, keyPrint: 'print-1' },
        { key: 'copilot', agent: 'copilot', email: null, keyPrint: 'print-1' },
      ]
      expect(folderHere(COPILOT, 'copilot', folders)).toBe('copilot')
    })

    it('takes no folder of the same name or e-mail holding another key, nor one of no key', () => {
      const folders: FolderHere[] = [
        { key: 'copilot', agent: 'copilot', email: null, keyPrint: 'print-2' },
        { key: 'signed', agent: 'copilot', email: 'john.doe@example.com' },
      ]
      expect(folderHere({ ...COPILOT, email: 'john.doe@example.com' }, 'copilot', folders)).toBeNull()
    })

    it('takes no folder of another agent holding the same key', () => {
      expect(folderHere(COPILOT, 'copilot', [{ key: 'copilot', agent: 'codex', email: null, keyPrint: 'print-1' }])).toBeNull()
    })
  })
})

describe('by the GitHub user (EKR-171)', () => {
  const hub: FolderHere[] = [
    { key: 'copilot', agent: 'copilot', signed: '101', email: 'copilot' },
    { key: 'oc', agent: 'opencode', signed: '101', email: null },
  ]

  it('tells the GitHub user id of a Copilot or OpenCode folder as its account', () => {
    expect(briefAccounts(hub)).toEqual({
      copilot: { agent: 'copilot', account: '101', email: 'copilot' },
      oc: { agent: 'opencode', account: '101', email: null },
    })
  })

  it('takes a folder of the same GitHub user under another token, name and sign-in, of the same agent only', () => {
    const brief = briefAccounts(hub)
    const here: FolderHere[] = [
      { key: 'other', agent: 'copilot', signed: '202', email: 'other' },
      { key: 'oc-here', agent: 'opencode', signed: '101', email: null },
      { key: 'machine', agent: 'copilot', signed: '101', email: 'machine' },
    ]
    expect(accountsHere(brief, here)).toEqual({ copilot: 'machine', oc: 'oc-here' })
    expect(folderHere(brief.copilot, 'copilot', [{ key: 'copilot', agent: 'copilot', signed: '202', email: 'copilot' }])).toBeNull()
  })
})

describe('accountsHere', () => {
  it("answers each hub folder of the brief with the machine's folder of its account, leaving out one with none", () => {
    const brief = { copilot: { agent: 'copilot', email: null, keyPrint: 'print-1' }, main: CLAUDE_ACCOUNT }
    const folders: FolderHere[] = [{ key: 'work', agent: 'copilot', email: null, keyPrint: 'print-1' }]
    expect(accountsHere(brief, folders)).toEqual({ copilot: 'work' })
  })

  it("puts the hub's links over the matching, a hub folder the brief tells nothing of too, and drops a link to a folder not here (EKR-170)", () => {
    const brief = { main: CLAUDE_ACCOUNT }
    const folders: FolderHere[] = [
      { key: 'main', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' },
      { key: 'bedrock', agent: 'claude', email: null },
      { key: 'copilot-oauth', agent: 'opencode', email: null },
    ]
    const links = { main: 'bedrock', zen: 'copilot-oauth', gone: 'removed' }
    expect(accountsHere(brief, folders, links)).toEqual({ main: 'bedrock', zen: 'copilot-oauth' })
  })
})

describe('the link of a hub folder (EKR-170)', () => {
  const folders: FolderHere[] = [
    { key: 'main', agent: 'claude', signed: 'account-1', email: 'john.doe@example.com' },
    { key: 'vertex', agent: 'claude', email: null },
  ]

  it('takes the linked folder over the one the account matches', () => {
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders, 'vertex')).toBe('vertex')
  })

  it('takes the linked folder of a hub folder the brief tells nothing of', () => {
    expect(folderHere(undefined, 'cloud', folders, 'vertex')).toBe('vertex')
  })

  it('goes by the matching when the linked folder is not here or is of another agent', () => {
    expect(folderHere(CLAUDE_ACCOUNT, 'main', folders, 'removed')).toBe('main')
    expect(folderHere({ agent: 'codex', email: null }, 'cx', folders, 'vertex')).toBeNull()
  })

  it('passes over a linked folder signed in to another account since, going by the matching (EKR-202)', () => {
    const resigned: FolderHere[] = [...folders, { key: 'other', agent: 'claude', signed: 'account-2', email: 'jane.doe@example.com' }]
    expect(folderHere(CLAUDE_ACCOUNT, 'main', resigned, 'other')).toBe('main')
    expect(folderHere({ agent: 'claude', email: 'john.doe@example.com' }, 'main', resigned, 'other')).toBe('main')
    expect(accountsHere({ main: CLAUDE_ACCOUNT }, resigned, { main: 'other' })).toEqual({ main: 'main' })
  })

  it('keeps a link where either side knows no account, or both know the same one (EKR-202)', () => {
    const tokened: FolderHere[] = [...folders, { key: 'token', agent: 'claude', token: 'account-1', email: null }]
    expect(folderHere({ agent: 'claude', email: null }, 'main', folders, 'vertex')).toBe('vertex')
    expect(folderHere(CLAUDE_ACCOUNT, 'cloud', tokened, 'token')).toBe('token')
  })
})

describe('the free OpenCode folder (EKR-170)', () => {
  const FREE = { agent: 'opencode', email: null, free: true as const }

  it('names a folder of no sign-in at all as free in the brief', () => {
    expect(briefAccounts([{ key: 'zen', agent: 'opencode', email: null, free: true }])).toEqual({ zen: FREE })
  })

  it('takes the free folder of the same name first, else any free folder of the agent, never one signed in', () => {
    const folders: FolderHere[] = [
      { key: 'oauth', agent: 'opencode', email: null },
      { key: 'opencode', agent: 'opencode', email: null, free: true },
      { key: 'zen', agent: 'opencode', email: null, free: true },
    ]
    expect(folderHere(FREE, 'zen', folders)).toBe('zen')
    expect(folderHere(FREE, 'free', folders)).toBe('opencode')
    expect(folderHere(FREE, 'oauth', [folders[0]!])).toBeNull()
  })

  it('wants a free folder made here only while the hub has one and this machine none', () => {
    const brief = { zen: FREE, main: CLAUDE_ACCOUNT }
    expect(freeMissing(brief, [{ key: 'oauth', agent: 'opencode', email: null }])).toBe(true)
    expect(freeMissing(brief, [{ key: 'opencode', agent: 'opencode', email: null, free: true }])).toBe(false)
    expect(freeMissing({ main: CLAUDE_ACCOUNT }, [])).toBe(false)
  })
})

describe('a cloud folder (EKR-172)', () => {
  const BEDROCK = 'bedrock:123456789012:eu-west-1'
  const WANTED = { agent: 'claude', email: null, cloudAccount: BEDROCK }

  it('names a cloud folder by its mark in the brief, and leaves out one whose mark is not read', () => {
    const folders: FolderHere[] = [
      { key: 'bedrock', agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: BEDROCK },
      { key: 'vertex', agent: 'claude', email: null, cloud: 'vertex' },
    ]
    expect(briefAccounts(folders)).toEqual({ bedrock: WANTED })
  })

  it('takes the folder of the same mark, the one of the same name first, whatever their names', () => {
    const folders: FolderHere[] = [
      { key: 'aws', agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: BEDROCK },
      { key: 'bedrock', agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: BEDROCK },
    ]
    expect(folderHere(WANTED, 'bedrock', folders)).toBe('bedrock')
    expect(folderHere(WANTED, 'work', folders)).toBe('aws')
  })

  it('takes no folder of another mark, another cloud or no cloud, even of the same name', () => {
    expect(folderHere(WANTED, 'bedrock', [{ key: 'bedrock', agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: 'bedrock:210987654321:eu-west-1' }])).toBeNull()
    expect(folderHere(WANTED, 'bedrock', [{ key: 'bedrock', agent: 'claude', email: null, cloud: 'vertex' }])).toBeNull()
    expect(folderHere(WANTED, 'bedrock', [{ key: 'bedrock', agent: 'claude', email: null }])).toBeNull()
  })

  it('takes the folder of the same name and cloud whose mark is not read here', () => {
    const folders: FolderHere[] = [
      { key: 'aws', agent: 'claude', email: null, cloud: 'bedrock' },
      { key: 'bedrock', agent: 'claude', email: null, cloud: 'bedrock' },
    ]
    expect(folderHere(WANTED, 'bedrock', folders)).toBe('bedrock')
    expect(folderHere(WANTED, 'work', folders)).toBeNull()
  })
})

it('passes over a signed-out shared folder another folder replaces, by its link and its name too (BTN-2587)', () => {
  const folders = [
    { key: 'global', agent: 'claude', email: 'john@example.com', signed: 'uuid', replaced: true as const },
    { key: 'john', agent: 'claude', email: 'john@example.com', signed: 'uuid' },
  ]
  const wanted = { agent: 'claude', account: 'uuid', email: 'john@example.com' }
  expect(folderHere(wanted, 'global', folders)).toBe('john')
  expect(folderHere(wanted, 'main', folders, 'global')).toBe('john')
})

describe('spareFolders (BTN-2695)', () => {
  const wanted = { agent: 'claude', account: 'uuid', email: 'john.doe@example.com' }
  const brief = { main: wanted }
  const global: FolderHere = { key: 'global', agent: 'claude', signed: 'uuid', email: 'john.doe@example.com' }
  const token: FolderHere = { key: 'token', agent: 'claude', token: 'uuid', email: 'john.doe@example.com' }
  const marks: Record<string, { id?: string; org?: string }> = { global: { id: 'uuid', org: 'org-1' }, token: { id: 'uuid', org: 'org-1' } }
  const spare = (over: { used?: string[]; folders?: FolderHere[]; links?: Record<string, string>; shared?: string | null; marks?: typeof marks } = {}) =>
    [...spareFolders(over.used ?? ['main'], brief, over.links ?? {}, over.folders ?? [global, token], over.shared === null ? undefined : (over.shared ?? 'global'), (key) => (over.marks ?? marks)[key] ?? {})]

  it('names the token folder the choice falls on once the shared sign-in ends', () => {
    expect(spare()).toEqual(['token'])
  })

  it('names none when the shared folder is on no working full sign-in', () => {
    expect(spare({ shared: null })).toEqual([])
  })

  it('names none when nothing Even Keel launches runs in the shared folder', () => {
    expect(spare({ used: [] })).toEqual([])
    expect(spare({ folders: [global, token, { key: 'main', agent: 'claude', signed: 'uuid', email: 'john.doe@example.com' }] })).toEqual([])
  })

  it('names none when the token was refused or ran out', () => {
    expect(spare({ folders: [global, { ...token, broken: true }] })).toEqual([])
  })

  it('names none when the folder is not on a token', () => {
    expect(spare({ folders: [global, { key: 'token', agent: 'claude', signed: 'uuid', email: 'john.doe@example.com' }] })).toEqual([])
  })

  it.each([
    ['another account id', { id: 'other', org: 'org-1' }],
    ['no account id', { org: 'org-1' }],
    ['another organization of the same e-mail', { id: 'uuid', org: 'org-2' }],
    ['no organization', { id: 'uuid' }],
  ])('names none for a token folder of %s', (_name, mark) => {
    expect(spare({ marks: { ...marks, token: mark } })).toEqual([])
  })

  it('names none when the shared folder names no account or organization', () => {
    expect(spare({ marks: { ...marks, global: { id: 'uuid' } } })).toEqual([])
    expect(spare({ marks: { global: {}, token: {} } })).toEqual([])
  })

  it('names none when a link by hand keeps the choice on the shared folder', () => {
    expect(spare({ links: { main: 'global' } })).toEqual([])
  })

  it('names none when another folder stands before it', () => {
    const full: FolderHere = { key: 'work', agent: 'claude', signed: 'uuid', email: 'john.doe@example.com' }
    expect(spare({ folders: [global, token, full] })).toEqual([])
  })

  it('never names a folder of another agent, two of one e-mail included', () => {
    const folders: FolderHere[] = [
      { key: 'opencode', agent: 'opencode', email: 'john.doe@example.com' },
      { key: 'opencode-2', agent: 'opencode', email: 'john.doe@example.com' },
    ]
    expect([...spareFolders(['opencode'], { opencode: { agent: 'opencode', email: 'john.doe@example.com' } }, {}, folders, undefined, () => ({ id: 'uuid', org: 'org-1' }))]).toEqual([])
  })
})
