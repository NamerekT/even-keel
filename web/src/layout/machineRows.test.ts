import { describe, expect, it, vi } from 'vitest'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import type { MachineCard } from '../../../src/state.js'
import type { MachineAccounts } from '../machineAccountView.js'
import { linkOutgrown, machineSend, machineSwitchOff } from './machineRows.js'

describe('machineSend', () => {
  const folders = new Map([['view-john', 'john-folder']])

  it('sends a row menu command as the machine\'s, naming its folder of the row', async () => {
    const send = vi.fn(async () => true)
    await expect(machineSend(send, 'pc', folders)('account/name', { account: 'view-john', name: 'Work' })).resolves.toBe(true)
    expect(send).toHaveBeenCalledWith('machines/account/name', { machine: 'pc', account: 'john-folder', name: 'Work' })
  })

  it.each(['remove', 'keep', 'app', 'switch'])('maps account/%s to the machine command', async (command) => {
    const send = vi.fn(async () => true)
    await machineSend(send, 'pc', folders)(`account/${command}`, { account: 'view-john', app: 'vscode' })
    expect(send).toHaveBeenCalledWith(`machines/account/${command}`, { machine: 'pc', account: 'john-folder', app: 'vscode' })
  })

  it('sends nothing for a row with no folder on the machine', async () => {
    const send = vi.fn(async () => true)
    await expect(machineSend(send, 'pc', folders)('account/remove', { account: 'hub-only' })).resolves.toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing for a command the machine does not take', async () => {
    const send = vi.fn(async () => true)
    await expect(machineSend(send, 'pc', folders)('account/remote', { account: 'view-john' })).resolves.toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('machineSwitchOff', () => {
  const entry = (key: string, email: string | null): AccountEntry => ({ key, agent: 'claude', status: email === null ? null : { email } }) as unknown as AccountEntry
  const accounts = (hubFolders: Map<string, string>): MachineAccounts => ({
    view: { accounts: [entry('view-john', 'john@example.com'), entry('view-key', null)] },
    away: new Map(), here: new Map(), folders: new Map([['view-john', 'john-folder'], ['view-key', 'key-folder']]), hubFolders,
  }) as unknown as MachineAccounts
  const project = (id: string, enabled: boolean) => ({ project: id, enabled, packagesBlocked: false, packagesUnready: [], trackerMissing: null })
  const card = { id: 'pc', name: 'Office PC', projects: [] as MachineCard['projects'] } as MachineCard

  it('lets Even Keel move to an account the hub has a folder of', () => {
    expect(machineSwitchOff(accounts(new Map([['view-john', 'hub-john']])), card, 'hub-jane')('view-john')).toBeUndefined()
  })

  it("offers no move to another folder of the account Even Keel is on already (BTN-2568)", () => {
    expect(machineSwitchOff(accounts(new Map([['view-john', 'hub-john']])), card, 'hub-john')('view-john')).toEqual({ code: 'machines.accountHeld', params: {} })
  })

  it('names the account the hub lacks by its e-mail, else by the machine\'s folder', () => {
    const off = machineSwitchOff(accounts(new Map()), card, '')
    expect(off('view-john')).toEqual({ code: 'machines.accountNotOnHub', params: { name: 'Office PC', account: 'john@example.com' } })
    expect(off('view-key')).toEqual({ code: 'machines.accountNotOnHub', params: { name: 'Office PC', account: 'key-folder' } })
  })

  it('offers the account to a project the machine takes tasks of, else to any of its pool (EKR-156)', () => {
    const taking = { ...card, projects: [project('off', false), project('on', true)] }
    expect(machineSwitchOff(accounts(new Map()), taking, '')('view-john')?.params).toEqual({ name: 'Office PC', account: 'john@example.com', project: 'on' })
    const resting = { ...card, projects: [project('off', false)] }
    expect(machineSwitchOff(accounts(new Map()), resting, '')('view-john')?.params).toEqual({ name: 'Office PC', account: 'john@example.com', project: 'off' })
  })
})

describe('linkOutgrown (EKR-202)', () => {
  const entry = (key: string, email: string | null, name: string | null = null): AccountEntry =>
    ({ key, agent: 'claude', name, status: email === null ? null : { email } }) as unknown as AccountEntry
  const accounts = {
    view: { accounts: [entry('view-john', 'john@example.com'), entry('view-key', null)] },
    folders: new Map([['view-john', 'john-folder'], ['view-key', 'key-folder']]),
    outgrown: new Map([['view-john', 'hub-jane'], ['view-key', 'hub-gone']]),
  } as unknown as MachineAccounts
  const hub = { active: '', accounts: [entry('hub-jane', 'jane@example.com', 'Jane')] } as unknown as AccountView
  const card = { id: 'pc', name: 'Office PC' } as MachineCard

  it("names the folder by its e-mail and the hub's account by its name, else by their keys", () => {
    expect(linkOutgrown(accounts, card, hub, 'view-john')).toEqual({ code: 'machines.linkOutgrown', params: { name: 'Office PC', account: 'john@example.com', hub: 'Jane' } })
    expect(linkOutgrown(accounts, card, hub, 'view-key')?.params).toEqual({ name: 'Office PC', account: 'key-folder', hub: 'hub-gone' })
  })

  it('says nothing of a folder whose link was never outgrown', () => {
    expect(linkOutgrown(accounts, card, hub, 'view-other')).toBeUndefined()
  })
})
