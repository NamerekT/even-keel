import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { cannotRun, launchBlockAt, namedBlock } from './block-names.js'

const machine = { id: 'm-1', name: 'Example box', own: false }
const missing = (downloading: boolean) => notice('agent.copyMissing', { title: 'Claude Code', agent: 'claude', downloading })

describe('a machine\'s launch block on the hub', () => {
  it('names the machine an account is absent on', () => {
    const block = notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: '', name: '' })
    expect(namedBlock(block, machine, [])).toEqual(notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: 'm-1', name: 'Example box' }))
  })

  it('names the machine elsewhere an account is signed out or its login run out on (BTN-2013)', () => {
    const named = (account: string) => notice('machines.accountSignedOut', { account, machine: 'm-1', name: 'Example box' })
    expect(namedBlock(notice('account.signedOut', { account: 'Work' }), machine, [])).toEqual(named('Work'))
    expect(namedBlock(notice('account.loginExpired', { account: 'john.doe@example.com' }), machine, [])).toEqual(named('john.doe@example.com'))
    expect(namedBlock(notice('account.signedOut', { account: 'Work' }), { ...machine, own: true }, [])).toEqual(notice('account.signedOut', { account: 'Work' }))
  })

  it('carries the agent and the folder of the sign-in there, so it opens at once (BTN-2560)', () => {
    const block = notice('account.loginExpired', { account: 'john.doe@example.com', agent: 'codex', folder: 'john' })
    expect(namedBlock(block, machine, [])).toMatchObject({ code: 'machines.accountSignedOut', params: { agent: 'codex', folder: 'john' } })
    const absent = notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: '', name: '', agent: 'codex' })
    expect(namedBlock(absent, machine, [])).toMatchObject({ params: { machine: 'm-1', agent: 'codex' } })
  })

  it('keeps the own machine\'s missing copy, which the hub\'s page downloads', () => {
    expect(namedBlock(missing(false), { ...machine, own: true }, [])).toEqual(missing(false))
  })

  it('tells a machine elsewhere downloading its copy from one waiting for the hub\'s consent or failed (BTN-1516)', () => {
    const named = (block: ReturnType<typeof missing>, consents: string[]) => namedBlock(block, machine, consents)
    expect(named(missing(true), [])).toEqual(notice('machines.copyMissing', { title: 'Claude Code', agent: 'claude', machine: 'm-1', name: 'Example box', state: 'downloading' }))
    expect(named(missing(false), []).params).toMatchObject({ state: 'consent' })
    expect(named(missing(false), ['claude']).params).toMatchObject({ state: 'failed' })
  })

  it("leads to the machine's levels where its profile and account are of different agents (BTN-2106)", () => {
    const pair = { task: 'ABC-1', agent: 'Codex', account: 'Work', accountAgent: 'Claude Code' }
    const block = notice('chain.profileAgent', pair)
    expect(namedBlock(block, machine, [])).toEqual(notice('machines.profileAgent', { ...pair, machine: 'm-1', name: 'Example box' }))
    expect(namedBlock(block, { ...machine, own: true }, [])).toBe(block)
  })

  it('tells a choice the machine cannot run from a block that passes', () => {
    expect(cannotRun(notice('machines.accountAbsent', { account: 'Work', machine: '', name: '' }))).toBe(true)
    expect(cannotRun(notice('chain.profileAgent', { task: 'ABC-1', agent: 'Codex', account: 'Work', accountAgent: 'Claude Code' }))).toBe(true)
    expect(cannotRun(notice('account.signedOut', { account: 'Work' }))).toBe(false)
    expect(cannotRun(undefined)).toBe(false)
  })

  it('leaves every other block as it is', () => {
    const other = notice('pool.noGit', {})
    expect(namedBlock(other, machine, [])).toBe(other)
    expect(namedBlock(undefined, machine, [])).toBeUndefined()
  })
})

describe('the launch block of a task, asked where it goes (BTN-1986)', () => {
  const absent = notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: '', name: '' })
  /** The account is signed in only on the machines listed. */
  const signedIn = (...machines: string[]) => {
    const asked: string[] = []
    const blockOf = (id: string) => {
      asked.push(id)
      return machines.includes(id) ? undefined : absent
    }
    return { asked, blockOf }
  }

  it('asks only the machine the task went to', () => {
    const { asked, blockOf } = signedIn('hub')
    expect(launchBlockAt({ bound: 'm-1', lane: 'hub', open: () => ['hub', 'm-1'] }, blockOf)).toEqual({ machine: 'm-1', block: absent })
    expect(asked).toEqual(['m-1'])
  })

  it("asks the lane's machine of a task bound to none, never the hub", () => {
    const { asked, blockOf } = signedIn('m-1')
    expect(launchBlockAt({ bound: undefined, lane: 'm-1', open: () => ['hub', 'm-1'] }, blockOf)).toBeUndefined()
    expect(asked).toEqual(['m-1'])
  })

  it('without a lane is no block when one machine the task may go to would start it', () => {
    const { blockOf } = signedIn('m-1')
    expect(launchBlockAt({ bound: undefined, lane: undefined, open: () => ['hub', 'm-1'] }, blockOf)).toBeUndefined()
  })

  it('without a lane names the first machine the task may go to when none would start it', () => {
    const { blockOf } = signedIn()
    expect(launchBlockAt({ bound: undefined, lane: undefined, open: () => ['m-1', 'm-2'] }, blockOf)).toEqual({ machine: 'm-1', block: absent })
  })

  it('asks nothing when no machine may take the task now: its lane asks once one does', () => {
    const { asked, blockOf } = signedIn()
    expect(launchBlockAt({ bound: undefined, lane: undefined, open: () => [] }, blockOf)).toBeUndefined()
    expect(asked).toEqual([])
  })
})
