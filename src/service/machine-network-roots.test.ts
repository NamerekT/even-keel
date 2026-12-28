import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseHubStore } from '../link/hub-store.js'
import { ROOTS_EVENT, type RootsView } from '../link/roots.js'
import type { MachineAbout } from '../link/view.js'
import { ABC, fixture } from '../storage/database.fixture.js'
import { hubHandlers } from './machine-network-briefs.js'
import { folderUnder, type NetworkHost, type PoolTarget } from './machine-network-options.js'
import { target } from './machine-network-pool.js'
import { removeFolder, setMainFolder } from './machine-network-roots.js'
import { outsideRoots, rootsInside } from './machine-roots.js'

const LAPTOP = '99999999-9999-4999-8999-999999999999'
const WORK = '/home/example/work'
const DISK = '/mnt/disk/projects'
const ABOUT: MachineAbout = {
  host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.5.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: true,
  root: WORK, roots: [{ folder: WORK }, { folder: DISK }], cli: 'even-keel',
}
const code = (expected: string, params?: object) => ({ notice: { code: expected, ...(params !== undefined && { params }) } })

describe("a machine's folders of projects on the hub (BTN-2126)", { timeout: 60_000 }, () => {
  const closing: Array<() => Promise<void>> = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  const started = async (about: MachineAbout = ABOUT, online = true) => {
    const db = await PGlite.create()
    closing.push(() => db.close())
    await db.exec(fixture(85))
    const store = new DatabaseHubStore(db)
    await db.query('update machines set joined_at = 1794653000000, invite_expires = null where id = $1', [LAPTOP])
    await store.described(LAPTOP, about)
    /** What was done, in order: the machine's commands, the briefs and the page's news. */
    const done: string[] = []
    const row = async () => (await db.query<{ folder: string | null }>('select folder from project_machines where project_id = $1 and machine_id = $2', [ABC, LAPTOP])).rows[0]?.folder
    const answer = (view: RootsView, said: string) => async () => {
      done.push(`${said}, the row says ${await row() ?? 'no folder'}`)
      return view
    }
    const services = {
      roots: {
        setMain: (folder: string) => answer({ root: folder, roots: ABOUT.roots! }, `main ${folder}`)(),
        remove: (folder: string) => answer({ root: WORK, roots: ABOUT.roots!.filter((each) => each.folder !== folder) }, `remove ${folder}`)(),
      },
    }
    const host = {
      options: {
        db, store, own: () => 'own', log: () => {}, changed: () => void done.push('changed'),
        repoOf: (project: string) => (project === ABC ? 'D:\\repos\\example' : undefined),
        peers: {},
      },
      hub: { connected: () => online, held: () => undefined },
      peers: new Map([[LAPTOP, { remote: { services: () => services } }]]),
      tooLarge: new Map(),
      foreign: async (machine: string) => (await store.machine(machine))!,
      folderOf: (_project: string, folder: string | null, root: string | null) => folder ?? (root === null ? undefined : folderUnder(root, 'D:\\repos\\example')),
      brief: async () => void done.push('brief'),
    } as unknown as NetworkHost
    const put = (folder: string | null) => db.query('update project_machines set folder = $3 where project_id = $1 and machine_id = $2', [ABC, LAPTOP, folder])
    const about$ = async () => (await store.machine(LAPTOP))!.about!
    return { host, done, row, put, about: about$ }
  }

  it('takes the list a machine tells after a change of it into its report and shows it at once', async () => {
    const { host, done, about } = await started()
    const view: RootsView = { root: WORK, roots: [{ folder: WORK }, { folder: DISK, missing: true }] }
    await hubHandlers(host).event(LAPTOP, { seq: 1, at: 1, type: ROOTS_EVENT, payload: view })
    expect(await about()).toEqual({ ...ABOUT, ...view })
    expect(done).toEqual(['changed'])

    await hubHandlers(host).event(LAPTOP, { seq: 2, at: 1, type: ROOTS_EVENT, payload: { root: 5 } })
    expect(await about()).toEqual({ ...ABOUT, ...view })
  })

  it('picks the main folder, and a project whose folder followed the main one keeps the folder it had', async () => {
    const { host, done, row, put, about } = await started()
    await put(null)
    await setMainFolder(host, LAPTOP, DISK)
    // The row is written before the machine changes: a brief between the two would move the project.
    expect(done).toEqual([`main ${DISK}, the row says ${WORK}/example`, 'brief', 'changed'])
    expect(await row()).toBe(`${WORK}/example`)
    expect((await about()).root).toBe(DISK)
  })

  it('takes a folder off the list', async () => {
    const { host, done, put, about } = await started()
    await put(`${WORK}/abc`)
    await removeFolder(host, LAPTOP, DISK)
    expect(done).toEqual([`remove ${DISK}, the row says ${WORK}/abc`, 'brief', 'changed'])
    expect((await about()).roots).toEqual([{ folder: WORK }])
  })

  it('refuses to take off the main folder and one that holds a connected project, turned off too, named in the refusal', async () => {
    const { host, done, put } = await started()
    await put(`${DISK}/abc`)
    await expect(removeFolder(host, LAPTOP, WORK)).rejects.toMatchObject(code('machines.folderMain', { folder: WORK }))
    await expect(removeFolder(host, LAPTOP, DISK)).rejects.toMatchObject(code('machines.folderHolds', { folder: DISK, projects: ABC }))
    expect(done).toEqual([])
  })

  it('takes off a folder that held only a project removed from the settings (BTN-2410)', async () => {
    const { host, put, about } = await started()
    await put(`${DISK}/abc`)
    host.options.repoOf = () => undefined
    await removeFolder(host, LAPTOP, DISK)
    expect((await about()).roots).toEqual([{ folder: WORK }])
  })

  it('takes off a folder whose project lies in another folder of the list too', async () => {
    const { host, put, about } = await started({ ...ABOUT, roots: [{ folder: WORK }, { folder: `${WORK}/abc` }] })
    await put(`${WORK}/abc`)
    await removeFolder(host, LAPTOP, `${WORK}/abc`)
    expect((await about()).roots).not.toContainEqual({ folder: `${WORK}/abc` })
  })

  it('refuses a folder not in the list, a machine older than the list and one off the link, asking the machine nothing', async () => {
    const { host, done } = await started()
    await expect(setMainFolder(host, LAPTOP, '/srv/else')).rejects.toMatchObject(code('machines.folderUnknown', { folder: '/srv/else' }))
    await expect(removeFolder(host, LAPTOP, '/srv/else')).rejects.toMatchObject(code('machines.folderUnknown'))
    const { roots: _roots, cli: _cli, ...old } = ABOUT
    const older = await started(old)
    await expect(setMainFolder(older.host, LAPTOP, WORK)).rejects.toMatchObject(code('machines.foldersOld', { name: 'Example laptop' }))
    await expect(removeFolder(older.host, LAPTOP, WORK)).rejects.toMatchObject(code('machines.foldersOld'))
    const away = await started(ABOUT, false)
    await expect(setMainFolder(away.host, LAPTOP, DISK)).rejects.toMatchObject(code('pool.offline'))
    expect([...done, ...older.done, ...away.done]).toEqual([])
  })

  it('refuses to make a folder the main one while it is not on the disk', async () => {
    const { host } = await started({ ...ABOUT, roots: [{ folder: WORK }, { folder: DISK, missing: true }] })
    await expect(setMainFolder(host, LAPTOP, DISK)).rejects.toMatchObject(code('machines.folderMissing', { folder: DISK }))
  })

  it('takes a repository by where a linked folder of projects leads, as the machine said, and refuses one outside (BTN-2684)', async () => {
    const roots = [{ folder: '/var/example/projects', real: '/private/var/example/projects' }]
    const { host } = await started({ ...ABOUT, root: roots[0]!.folder, roots })
    const linked = await target(host, LAPTOP)
    expect(outsideRoots('/private/var/example/projects/abc', linked)).toBeUndefined()
    expect(outsideRoots('/var/example/projects/abc', linked)).toBeUndefined()
    // A link inside that leads out: git on the machine names the folder by where it is.
    expect(outsideRoots('/private/var/example/else', linked)?.params).toMatchObject({ folder: '/private/var/example/else', root: '/var/example/projects' })
    expect(rootsInside((await host.options.store.machine(LAPTOP))!.about!, [{ project: ABC, folder: '/private/var/example/projects/abc' }]))
      .toMatchObject([{ projects: [ABC], holds: [ABC] }])
  })
})

describe('a folder against the list of a machine (BTN-2126)', () => {
  const target: PoolTarget = { id: LAPTOP, name: 'Example laptop', root: 'C:\\Projects', roots: ['C:\\Projects', 'D:\\'], cli: 'even-keel' }

  it('takes a folder inside any of them', () => {
    expect(outsideRoots('c:\\projects\\abc', target)).toBeUndefined()
    expect(outsideRoots('D:\\abc', target)).toBeUndefined()
  })

  it('names every folder and the command that adds this one', () => {
    expect(outsideRoots('E:\\my work\\abc', target)).toEqual({
      code: 'pool.outside',
      params: { folder: 'E:\\my work\\abc', root: 'C:\\Projects, D:\\', command: 'even-keel folders add "E:\\my work\\abc"' },
    })
  })

  it('has no command for a machine older than it', () => {
    const { cli: _cli, ...old } = target
    expect(outsideRoots('E:\\abc', { ...old, roots: ['C:\\Projects'] })?.params).toEqual({ folder: 'E:\\abc', root: 'C:\\Projects' })
  })

  it('says which projects lie in each folder and which of them hold it', () => {
    const about = { root: 'C:\\Projects', roots: [{ folder: 'C:\\Projects' }, { folder: 'C:\\Projects\\abc' }, { folder: 'D:\\', missing: true as const }] }
    const rows = [{ project: 'p1', folder: 'C:\\Projects\\abc' }, { project: 'p2', folder: 'D:\\def' }, { project: 'p3', folder: 'C:\\Projects\\ghi' }]
    expect(rootsInside(about, rows)).toEqual([
      { folder: 'C:\\Projects', main: true, projects: ['p1', 'p3'], holds: ['p3'] },
      { folder: 'C:\\Projects\\abc', projects: ['p1'], holds: [] },
      { folder: 'D:\\', missing: true, projects: ['p2'], holds: ['p2'] },
    ])
    expect(rootsInside({ root: '/srv' }, [])).toEqual([{ folder: '/srv', main: true, projects: [], holds: [] }])
    expect(rootsInside({ root: null }, [])).toEqual([])
  })
})
