import { describe, expect, it } from 'vitest'
import type { MachineAccount } from '../link/view.js'
import type { AccountEntry } from './model.js'
import { hubFolderWay, machineFolderWay } from './sign-in-way.js'

const entry = (over: Partial<AccountEntry> = {}) => ({ key: 'work', agent: 'claude', apiKey: false, status: null, ...over }) as AccountEntry
const there = (over: Partial<MachineAccount> = {}): MachineAccount => ({ key: 'work', agent: 'claude', email: null, signedIn: false, ...over })
const longToken = { until: null } as AccountEntry['longToken']
const cloud = { cloud: 'bedrock' } as AccountEntry['cloud']

describe('the way a folder signs in', () => {
  it('reads the hub folder: a long token, a key of its own, a secret kept elsewhere or a subscription', () => {
    expect(hubFolderWay(entry({ longToken, keyReplaceable: true }))).toBe('token')
    expect(hubFolderWay(entry({ apiKey: true, keyReplaceable: true }))).toBe('key')
    // OpenCode Go's subscription key pays no token, and still signs in by a key only.
    expect(hubFolderWay(entry({ agent: 'opencode', keyReplaceable: true }))).toBe('key')
    expect(hubFolderWay(entry({ longToken }))).toBe('outside')
    expect(hubFolderWay(entry({ apiKey: true }))).toBe('outside')
    expect(hubFolderWay(entry({ cloud }))).toBe('outside')
    expect(hubFolderWay(entry())).toBeUndefined()
  })

  it('reads a machine folder by what the machine tells of it', () => {
    expect(machineFolderWay(there({ longToken: true }), [])).toBe('token')
    expect(machineFolderWay(there({ paysPerToken: true, keyReplaceable: true }), [])).toBe('key')
    expect(machineFolderWay(there({ paysPerToken: true }), [])).toBe('outside')
    expect(machineFolderWay(there(), [])).toBeUndefined()
  })

  it('takes the hub folder of the same key for a machine folder that tells nothing of its sign-in', () => {
    expect(machineFolderWay(there(), [entry({ longToken })])).toBe('outside')
    expect(machineFolderWay(there(), [entry({ apiKey: true })])).toBe('outside')
    expect(machineFolderWay(there(), [entry({ agent: 'codex', apiKey: true })])).toBeUndefined()
    // Known by its e-mail, it is a subscription's, whatever the hub's folder runs on.
    expect(machineFolderWay(there({ email: 'john.doe@example.com' }), [entry({ longToken })])).toBeUndefined()
  })
})
