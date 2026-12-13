import { describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionStart } from '../agent/contract.js'
import { notice } from '../notice/notice.js'
import { plainRun, runChoice } from '../sessions/launch.js'
import { chainWindow, mismatchedAccount, mismatchNotice, wireRequireModel } from './accounts.js'

const choice = (profile: Parameters<typeof plainRun>[2], has = true) => runChoice(undefined, plainRun('claude', 'main', profile), () => has)

describe('mismatchNotice (BTN-2104)', () => {
  it('names the task, both agents and the account of a profile of another agent', () => {
    expect(mismatchNotice(choice({ provider: 'codex' }), 'ABC-1', 'Main')).toEqual({
      code: 'chain.profileAgent', params: { task: 'ABC-1', agent: 'Codex', account: 'Main', accountAgent: 'Claude' },
    })
  })

  it('names the account that is not there, and says nothing of one that is', () => {
    expect(mismatchNotice(choice({ provider: 'claude' }, false), 'ABC-1')).toEqual({ code: 'chain.noAccount', params: { task: 'ABC-1', agent: 'Claude', account: 'main' } })
    expect(mismatchNotice(choice({ provider: 'claude' }), 'ABC-1')).toBeUndefined()
  })
})

describe('mismatchedAccount (BTN-2113)', () => {
  const on = (account: string, names: Record<string, string | null>, emails: Record<string, string | null> = {}) => ({
    account: { view: { accounts: Object.entries(names).map(([key, name]) => ({ key, name })) } },
    brief: { accountOf: (key: string) => (key in emails ? { agent: 'claude', email: emails[key]! } : undefined) },
    choice: { account },
  })
  const said = ({ choice, ...ctx }: ReturnType<typeof on>, absent?: string) =>
    mismatchedAccount(ctx as unknown as Parameters<typeof mismatchedAccount>[0], { ...choice, ...(absent !== undefined && { absent }) })

  it('is the name the user gave it, else its e-mail, else the folder, which the page names itself', () => {
    expect(said(on('work', { work: 'Work' }, { work: 'john.doe@example.com' }))).toBe('Work')
    expect(said(on('work', { work: null }, { work: 'john.doe@example.com' }))).toBe('john.doe@example.com')
    expect(said(on('opencode', { opencode: null }, { opencode: null }))).toBe('opencode')
  })

  it("is the hub's folder where this machine has none of the account, never a folder of that name here", () => {
    expect(said(on('', { work: 'Another one' }, { work: 'john.doe@example.com' }), 'work')).toBe('work')
  })
})

describe('a launch refused for its model (BTN-2113)', () => {
  it('leaves what the account has in the log: the page only says that the model is not there', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const refusal = notice('chain.unknownModel', { task: 'ABC-1', model: 'gpt-6-luna', agent: 'Codex', account: 'codex', known: Array.from({ length: 10 }, (_, at) => `m${at}`) })
    const requireModel = wireRequireModel({ models: { refusal: async (_home: unknown, _task: string, model: string | null) => (model === 'gpt-6-luna' ? refusal : undefined) } } as unknown as Parameters<typeof wireRequireModel>[0])
    const home = { key: 'codex' } as AccountHome
    await expect(requireModel(home, { name: 'ABC-1', model: 'gpt-6-luna' } as SessionStart)).rejects.toMatchObject({ notice: refusal })
    expect(warned.mock.calls).toEqual([['models: ABC-1 is to run on gpt-6-luna; the account codex has m0, m1, m2, m3, m4, m5, m6, m7 and 2 more']])
    await requireModel(home, { name: 'ABC-1', model: 'm0' } as SessionStart)
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })
})

describe('chainWindow (BTN-2104)', () => {
  it("is the profile's for a session of its agent only", () => {
    const run = choice({ provider: 'claude', window: 300_000 })
    expect(chainWindow(run, 'claude')).toBe(300_000)
    expect(chainWindow(run, 'codex')).toBeNull()
    expect(chainWindow(choice({}), 'claude')).toBeNull()
  })
})
