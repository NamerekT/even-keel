import { describe, expect, it } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { MachineCard, MachineView } from '../../../src/state.js'
import { EMPTY_FIELDS, type WizardFields } from './projectWizard.js'
import {
  alsoMachines,
  alsoShown,
  blockShown,
  folderBlocked,
  hubAlso,
  joinOnMachine,
  lastFolder,
  machineFolder,
  machinesDraft,
  blockedMachine,
  probingMachines,
  mainId,
  mainOf,
  mainRootOf,
  pickedRoot,
  presentRoots,
  remoteOf,
  rowState,
  wizardMachines,
  type WizardMachine,
} from './machinePicks.js'

const fields = (change: Partial<WizardFields>): WizardFields => ({ ...EMPTY_FIELDS, target: 'https://git.example.com/acme/shop.git', ...change })

const card = (id: string, change: Partial<MachineCard> = {}): MachineCard => ({
  id, name: id, color: '#888', own: false, online: true, offlineSince: null, gitUser: true, agents: ['claude'], limitedUntil: {}, projects: [], accounts: [], active: null, ...change,
})

const view = (id: string, os: string, root: string | null): MachineView => ({
  id, name: id, createdAt: 0, revokedAt: null, inviteExpires: null, joinedAt: 1, host: id, online: true, projects: [], taken: [],
  about: { host: id, os, evenKeel: '0.4.0', node: '24', git: '2.47', agents: {}, gitUser: true, root },
})

const hub: WizardMachine = { id: 'pc', name: 'hub', color: '#888', own: true, online: true, offlineSince: null, os: 'linux', root: null, agents: ['claude'] }
const laptop: WizardMachine = { ...hub, id: 'laptop', name: 'laptop', own: false, os: 'win32 10', root: 'C:\\Users\\dev\\projects' }
const mini: WizardMachine = { ...laptop, id: 'mini', name: 'mini', os: 'linux 6.8', root: '/home/dev/projects' }
const gone: WizardMachine = { ...mini, id: 'gone', name: 'gone', online: false, offlineSince: 1 }

describe("the wizard's machines (BTN-1297)", () => {
  it('reads the hub first, each machine elsewhere with its system and folder of projects', () => {
    const machines = wizardMachines([card('mini'), card('pc', { own: true })], [view('mini', 'linux 6.8', '/home/dev/projects')], 'win32')
    expect(machines.map((each) => [each.id, each.os, each.root])).toEqual([
      ['pc', 'win32', null],
      ['mini', 'linux 6.8', '/home/dev/projects'],
    ])
  })

  it('shows the block only for a git project with a machine elsewhere', () => {
    expect(blockShown(fields({}), [hub])).toBe(false)
    expect(blockShown(fields({}), [hub, mini])).toBe(true)
    expect(blockShown(fields({ git: false }), [hub, mini])).toBe(false)
  })

  it('takes the remote from an address or an existing checkout, blank where the project has none yet (BTN-2728)', () => {
    expect(remoteOf(fields({}), null)).toBe('https://git.example.com/acme/shop.git')
    const existing = fields({ target: '/home/node/shop' })
    expect(remoteOf(existing, { as: 'existing', remote: { name: 'origin', url: 'git@example.com:acme/shop.git' } })).toBe('git@example.com:acme/shop.git')
    expect(remoteOf(existing, { as: 'existing', remote: null })).toBe('')
    for (const as of ['name', 'here', 'make'] as const) expect(remoteOf(fields({ target: 'shop' }), { as })).toBe('')
    expect(remoteOf(existing, null)).toBeNull()
    expect(remoteOf(fields({ git: false, target: 'shop' }), { as: 'name' })).toBeNull()
  })

  it('opens a machine elsewhere only online and with a folder of projects', () => {
    expect(rowState(hub)).toBe('open')
    expect(rowState(mini)).toBe('open')
    expect(rowState(gone)).toBe('offline')
    expect(rowState({ ...mini, root: null })).toBe('noRoot')
  })

  it('takes the hub as the main machine until an open machine elsewhere is picked, the pick kept while it is closed (BTN-2092)', () => {
    expect(mainOf(fields({}), [hub, mini])).toBe(hub)
    expect(mainOf(fields({ main: 'mini' }), [hub, mini])).toBe(mini)
    expect(mainId(fields({ main: 'mini' }), [hub, mini])).toBe('mini')
    expect(mainId(fields({ main: 'gone' }), [hub, gone])).toBe('')
    expect(mainId(fields({ main: 'left' }), [hub, mini])).toBe('')
    expect(mainId(fields({ main: 'mini', git: false }), [hub, mini])).toBe('')
    expect(mainOf(fields({ main: 'gone' }), [hub, { ...gone, online: true }])?.id).toBe('gone')
  })

  it('lists every machine but the main one under "Also on machines", only while the project has a remote', () => {
    const remote = 'https://example.com/a.git'
    expect(alsoMachines(fields({}), [hub, laptop, mini]).map((each) => each.id)).toEqual(['laptop', 'mini'])
    expect(alsoMachines(fields({ main: 'mini' }), [hub, laptop, mini]).map((each) => each.id)).toEqual(['pc', 'laptop'])
    expect(alsoShown(fields({}), [hub, mini], remote)).toBe(true)
    expect(alsoShown(fields({}), [hub, mini], null)).toBe(false)
    expect(alsoShown(fields({}), [hub], remote)).toBe(false)
  })

  it("joins a name under a machine's folder of projects in its own way of writing paths", () => {
    expect(joinOnMachine('/home/dev/projects/', 'apps/shop')).toBe('/home/dev/projects/apps/shop')
    expect(joinOnMachine('C:\\Users\\dev\\projects', 'apps/shop')).toBe('C:\\Users\\dev\\projects\\apps\\shop')
    expect(joinOnMachine('D:/Projects', 'apps\\shop')).toBe('D:/Projects/apps/shop')
  })

  it("names a machine's folder by the typed name, the hub's folder name, or another folder's full path", () => {
    expect(machineFolder({ folder: '', other: false, path: '' }, mini, 'shop')).toBe('/home/dev/projects/shop')
    expect(machineFolder({ folder: ' apps/shop ', other: false, path: '' }, mini, 'shop')).toBe('/home/dev/projects/apps/shop')
    expect(machineFolder({ folder: 'x', other: true, path: ' /srv/shop ' }, mini, 'shop')).toBe('/srv/shop')
    expect(machineFolder({ folder: '', other: true, path: '' }, mini, 'shop')).toBeNull()
    expect(machineFolder({ folder: '', other: false, path: '' }, mini, '')).toBeNull()
  })

  it("takes only a full path on a machine that did not report its folder of projects (BTN-1298)", () => {
    expect(machineFolder({ folder: 'shop', other: false, path: ' /srv/shop ' }, { root: null }, 'shop')).toBe('/srv/shop')
    expect(machineFolder({ folder: 'shop', other: false, path: '' }, { root: null }, 'shop')).toBeNull()
  })

  it('holds the button on a full path left blank or a folder taken, never on one being asked', () => {
    const taken = { state: 'taken' as const, notice: notice('pool.foreignRepo', { folder: '/home/dev/projects/shop', remote: 'https://forge.example.com/shop.git' }) }
    expect(folderBlocked({ folder: '', other: false, path: '' }, mini, undefined)).toBe(false)
    expect(folderBlocked({ folder: '', other: false, path: '' }, mini, { state: 'free' })).toBe(false)
    expect(folderBlocked({ folder: '', other: false, path: '' }, mini, taken)).toBe(true)
    expect(folderBlocked({ folder: '', other: true, path: ' ' }, mini, undefined)).toBe(true)
    expect(folderBlocked({ folder: 'shop', other: false, path: '' }, { root: null }, undefined)).toBe(true)
  })

  it("names a project's folder on a machine by its hub folder's last part", () => {
    expect(lastFolder('D:\\repos\\shop\\')).toBe('shop')
    expect(lastFolder('/srv/repos/shop')).toBe('shop')
    expect(lastFolder('')).toBe('')
  })

  it('sends the ticked open machines with their folders', () => {
    const machines = [hub, laptop, mini, gone]
    const picks = {
      laptop: { on: true, folder: '', other: false, path: '' },
      mini: { on: false, folder: 'kept', other: false, path: '' },
      gone: { on: true, folder: '', other: false, path: '' },
    }
    const remote = 'https://git.example.com/acme/shop.git'
    expect(machinesDraft(fields({ machines: picks }), machines, remote, 'shop')).toEqual({ machines: [{ machine: 'laptop', folder: 'C:\\Users\\dev\\projects\\shop' }] })
    expect(machinesDraft(fields({ machines: picks }), machines, remote, '')).toEqual({ machines: [{ machine: 'laptop' }] })
  })

  it('under a main machine elsewhere sends the hub on only when ticked, and never the main one among the others', () => {
    const remote = 'https://git.example.com/acme/shop.git'
    const picks = { pc: { on: true, folder: '', other: false, path: '' }, mini: { on: true, folder: '', other: false, path: '' } }
    expect(machinesDraft(fields({ main: 'mini', machines: picks }), [hub, mini], remote, 'shop')).toEqual({ here: true })
    expect(machinesDraft(fields({ main: 'mini' }), [hub, mini], remote, 'shop')).toEqual({})
    expect(hubAlso(fields({ main: 'mini', machines: picks }), [hub, mini], remote)).toBe(true)
    expect(hubAlso(fields({ machines: picks }), [hub, mini], remote)).toBe(false)
  })

  it('sends no other machine without a remote, the ticks kept for when it comes back', () => {
    const picks = { pc: { on: true, folder: '', other: false, path: '' }, laptop: { on: true, folder: '', other: false, path: '' } }
    const picked = fields({ main: 'mini', machines: picks })
    expect(machinesDraft(picked, [hub, laptop, mini], null, 'shop')).toEqual({})
    expect(hubAlso(picked, [hub, laptop, mini], null)).toBe(false)
    expect(machinesDraft(picked, [hub, laptop, mini], 'https://example.com/a.git', 'shop')).toEqual({ machines: [{ machine: 'laptop', folder: 'C:\\Users\\dev\\projects\\shop' }], here: true })
    expect(machinesDraft(fields({}), [hub], 'https://example.com/a.git', 'shop')).toEqual({})
  })

  describe('a machine with several folders of projects (BTN-2126)', () => {
    const many: WizardMachine = { ...mini, roots: [{ folder: '/mnt/work' }, { folder: '/home/dev/projects' }, { folder: '/mnt/usb', missing: true }] }

    it("reads the machine's list", () => {
      const seen = view('mini', 'linux 6.8', '/home/dev/projects')
      const machines = wizardMachines([card('mini')], [{ ...seen, about: { ...seen.about!, roots: many.roots! } }], 'linux')
      expect(machines[0]?.roots).toEqual(many.roots)
    })

    it('offers the folders that are there, the main one picked until another is', () => {
      expect(presentRoots(many)).toEqual(['/mnt/work', '/home/dev/projects'])
      expect(presentRoots(mini)).toEqual(['/home/dev/projects'])
      expect(presentRoots({ root: null })).toEqual([])
      expect(pickedRoot(many)).toBe('/home/dev/projects')
      expect(pickedRoot(many, '/mnt/work')).toBe('/mnt/work')
      expect(pickedRoot(many, '/mnt/usb')).toBe('/home/dev/projects')
      expect(pickedRoot(many, '/gone')).toBe('/home/dev/projects')
    })

    it('takes the first one there while the main one is missing, and the main one when none is', () => {
      const unplugged = { root: '/mnt/usb', roots: [{ folder: '/mnt/usb', missing: true as const }, { folder: '/mnt/work' }] }
      expect(pickedRoot(unplugged)).toBe('/mnt/work')
      expect(pickedRoot({ root: '/mnt/usb', roots: [{ folder: '/mnt/usb', missing: true }] })).toBe('/mnt/usb')
      expect(pickedRoot({ root: null })).toBeNull()
    })

    it('puts the project into the folder picked', () => {
      expect(machineFolder({ folder: '', other: false, path: '', root: '/mnt/work' }, many, 'shop')).toBe('/mnt/work/shop')
      expect(machineFolder({ folder: '', other: true, path: '/srv/shop', root: '/mnt/work' }, many, 'shop')).toBe('/srv/shop')
    })

    it("names the main machine's folder in the draft only when it is not the one the machine takes itself", () => {
      const picked = { main: 'mini', mainRoot: '/mnt/work' }
      expect(mainRootOf(fields(picked), [hub, many])).toBe('/mnt/work')
      expect(mainRootOf(fields({ main: 'mini' }), [hub, many])).toBe('')
      expect(mainRootOf(fields({ ...picked, main: '' }), [hub, many])).toBe('')
      const unplugged = { ...many, root: '/mnt/usb' }
      expect(mainRootOf(fields({ main: 'mini' }), [hub, unplugged])).toBe('/mnt/work')
    })
  })

  it('wants a ticked machine with a folder that is not taken, and says whose the reason is', () => {
    const remote = 'https://example.com/a.git'
    expect(blockedMachine(fields({}), [hub, mini], remote, {})).toBeNull()
    const on = fields({ machines: { mini: { on: true, folder: '', other: false, path: '' } } })
    expect(blockedMachine(on, [hub, mini], remote, {})).toBeNull()
    const taken = { state: 'taken', notice: { code: 'pool.foreignRepo', params: { folder: '/home/dev/projects/shop', remote } } } as const
    expect(blockedMachine(on, [hub, mini], remote, { mini: taken })).toEqual({ id: 'mini', own: false })
    const blank = fields({ machines: { mini: { on: true, folder: '', other: true, path: ' ' } } })
    expect(blockedMachine(blank, [hub, mini], remote, {})).toEqual({ id: 'mini', own: true })
  })

  it('counts a ticked folder as asked about until its machine answers', () => {
    const remote = 'https://example.com/a.git'
    const on = fields({ machines: { mini: { on: true, folder: '', other: false, path: '' } } })
    expect(probingMachines(on, [hub, mini], remote, 'shop', {})).toBe(true)
    expect(probingMachines(on, [hub, mini], remote, 'shop', { mini: { state: 'free' } })).toBe(false)
    expect(probingMachines(fields({}), [hub, mini], remote, 'shop', {})).toBe(false)
    const blank = fields({ machines: { mini: { on: true, folder: '', other: true, path: '' } } })
    expect(probingMachines(blank, [hub, mini], remote, 'shop', {})).toBe(false)
  })
})
