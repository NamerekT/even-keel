import { describe, expect, it } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { GitSource } from '../../../src/state.js'
import { NEW_PICK, type WizardMachine } from './machinePicks.js'
import { EMPTY_FIELDS, type WizardFields } from './projectWizard.js'
import { serverAsk, serverHold, type ServerRepo } from './wizardGitServer.js'

const hub: WizardMachine = { id: 'pc', name: 'hub', color: '#888', own: true, online: true, offlineSince: null, os: 'linux', root: null, agents: ['claude'] }
const laptop: WizardMachine = { ...hub, id: 'laptop', name: 'laptop', own: false, root: '/home/dev/projects' }
const machines = [hub, laptop]
const picked = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { ...NEW_PICK, on: true }]))
const fields = (change: Partial<WizardFields>): WizardFields => ({ ...EMPTY_FIELDS, target: '/home/dev/shop', machines: picked('laptop'), ...change })

const fresh: ServerRepo = { read: { as: 'here' }, root: '/home/dev/shop', current: null }
const checkout: ServerRepo = { read: { as: 'existing', remote: { name: 'origin', url: 'git@example.com:acme/shop.git' } }, root: '/home/dev/shop', current: 'trunk' }

describe('the folder the wizard asks the git server about (BTN-2728)', () => {
  it('is the main machine one, while a machine besides it is ticked', () => {
    expect(serverAsk(fields({}), machines, fresh)).toEqual({ from: 'pc', folder: '/home/dev/shop', branch: 'main', noRemote: true })
    expect(serverAsk(fields({ branch: 'next' }), machines, checkout)).toEqual({ from: 'pc', folder: '/home/dev/shop', branch: 'next', noRemote: false })
    expect(serverAsk(fields({}), machines, checkout)).toMatchObject({ branch: 'trunk' })
    expect(serverAsk(fields({ main: 'laptop', machines: picked('pc') }), machines, fresh)).toMatchObject({ from: 'laptop' })
  })

  it('is none with nothing else ticked, without git, for a clone or before the folder is read', () => {
    expect(serverAsk(fields({ machines: {} }), machines, fresh)).toBeNull()
    // The main machine's own tick is no other machine.
    expect(serverAsk(fields({ main: 'laptop' }), machines, fresh)).toBeNull()
    expect(serverAsk(fields({ git: false }), machines, fresh)).toBeNull()
    expect(serverAsk(fields({ target: 'https://git.example.com/acme/shop.git' }), machines, { ...fresh, read: { as: 'clone', host: 'git.example.com' } })).toBeNull()
    expect(serverAsk(fields({}), machines, null)).toBeNull()
  })
})

describe('what the git server holds "Add project" by (BTN-2728)', () => {
  const said = { from: 'hub', branch: 'main' }
  const none: GitSource = { ...said, state: 'noRemote' }
  const url = 'https://git.example.com/acme/new.git'
  const asked = serverAsk(fields({}), machines, fresh)

  it('holds nothing while no machine needs the server, or it has the project already', () => {
    expect(serverHold(null, { source: null, checked: undefined }, '')).toEqual({ shown: false, send: {}, gap: null, pending: false })
    expect(serverHold(asked, { source: { ...said, state: 'ready', address: url }, checked: undefined }, '')).toEqual({ shown: false, send: {}, gap: null, pending: false })
  })

  it('wants the address of an empty repository where the project has none', () => {
    const blank = serverHold(asked, { source: none, checked: undefined }, ' ')
    expect(blank).toMatchObject({ shown: true, gap: { own: true }, pending: false })
    expect(serverHold(asked, { source: none, checked: undefined }, url)).toMatchObject({ gap: null, pending: true })
    for (const checked of ['taken', 'denied', 'invalid'] as const) expect(serverHold(asked, { source: none, checked }, url)).toMatchObject({ gap: { own: false }, pending: false })
    expect(serverHold(asked, { source: none, checked: 'empty' }, ` ${url} `)).toEqual({ shown: true, send: { send: true, address: url }, gap: null, pending: false })
  })

  it('sends a branch the server lacks, waits for the answer and stops at a machine off the link', () => {
    expect(serverHold(asked, { source: { ...said, state: 'notPushed', address: url }, checked: undefined }, '')).toEqual({ shown: true, send: { send: true }, gap: null, pending: false })
    expect(serverHold(asked, { source: null, checked: undefined }, '')).toMatchObject({ shown: false, gap: null, pending: true })
    const off: GitSource = { ...said, state: 'unreachable', notice: notice('pool.offline', { name: 'hub' }) }
    expect(serverHold(asked, { source: off, checked: undefined }, '')).toMatchObject({ shown: true, gap: { own: false }, pending: false })
  })
})
