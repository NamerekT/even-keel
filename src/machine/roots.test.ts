import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseMachineStore, openMachineDatabase, storeJoin } from '../link/machine-store.js'
import type { RootsView } from '../link/roots.js'
import { cliOf, ProjectRoots } from './roots.js'

describe("a machine's folders of projects", { timeout: 120_000 }, () => {
  let db: PGlite
  let dir: string
  let main: string
  let other: string
  let told: RootsView[]
  let released: string[]
  let roots: ProjectRoots

  beforeAll(async () => {
    db = await openMachineDatabase(undefined)
  })
  afterAll(async () => db.close())

  beforeEach(async () => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'ek-roots-')))
    main = join(dir, 'projects')
    other = join(dir, 'other')
    mkdirSync(main)
    mkdirSync(other)
    await storeJoin(db, 'fake-token', main)
    told = []
    released = []
    roots = new ProjectRoots({
      db,
      marks: { claim: async () => undefined, release: async (folders) => void released.push(...folders) },
      changed: (view) => told.push(view),
    })
    await roots.check()
    told.length = 0
    return () => rmSync(dir, { recursive: true, force: true })
  })

  it('starts with the folder of the join as the main one', () => {
    expect(roots.view).toEqual({ root: main, roots: [{ folder: main }] })
  })

  it('adds a folder after the others, tells of it and lets the hub into it', async () => {
    expect(await roots.add(`${other}${process.platform === 'win32' ? '\\' : '/'}`)).toEqual({ folder: other, added: true })
    expect(told).toEqual([{ root: main, roots: [{ folder: main }, { folder: other }] }])
    expect(await new DatabaseMachineStore(db).roots()).toEqual([main, other])
  })

  it('answers that a folder of the list or inside it is available already and adds no second line', async () => {
    mkdirSync(join(main, 'example'))
    expect(await roots.add(main)).toEqual({ folder: main, inside: main })
    expect(await roots.add(join(main, 'example'))).toEqual({ folder: join(main, 'example'), inside: main })
    expect(told).toEqual([])
  })

  it('adds the folder that holds a listed one', async () => {
    expect(await roots.add(dir)).toEqual({ folder: dir, added: true })
  })

  it('refuses a folder that is not there and makes none, and a path that is not whole', async () => {
    const typo = join(dir, 'projcts')
    expect(await roots.add(typo)).toEqual({ folder: typo, refused: 'missing' })
    expect(existsSync(typo)).toBe(false)
    expect(await roots.add('projects')).toEqual({ folder: 'projects', refused: 'relative' })
    expect(told).toEqual([])
  })

  it('makes another folder the main one, and knows no folder outside the list', async () => {
    await roots.add(other)
    expect(await roots.setMain(other)).toEqual({ root: other, roots: [{ folder: main }, { folder: other }] })
    await expect(roots.setMain(join(dir, 'elsewhere'))).rejects.toThrow(/not a folder of projects/)
    expect(roots.view.root).toBe(other)
  })

  it('takes a folder off with what it agreed to in it, leaves what another folder holds and the disk', async () => {
    mkdirSync(join(other, 'example'))
    await roots.add(other)
    const store = new DatabaseMachineStore(db)
    await store.agree('project-1', join(main, 'first'))
    await store.agree('project-2', join(other, 'example'))
    expect(await roots.remove(other)).toEqual({ root: main, roots: [{ folder: main }] })
    expect(await store.consents()).toEqual([{ project: 'project-1', folder: join(main, 'first') }])
    expect(released).toEqual([join(other, 'example')])
    expect(existsSync(join(other, 'example'))).toBe(true)
  })

  it('keeps the agreement to a project another folder of the list holds too', async () => {
    await roots.add(dir)
    const store = new DatabaseMachineStore(db)
    await store.agree('project-1', join(main, 'first'))
    await roots.setMain(dir)
    await roots.remove(main)
    expect(await store.consents()).toEqual([{ project: 'project-1', folder: join(main, 'first') }])
  })

  it('tells where a folder written through a link leads, so that the hub takes a repository git names by that (BTN-2684)', async () => {
    const linked = join(dir, 'linked')
    symlinkSync(other, linked, 'junction')
    expect(await roots.add(linked)).toEqual({ folder: linked, added: true })
    expect(told.at(-1)?.roots).toEqual([{ folder: main }, { folder: linked, real: other }])
  })

  it('does not take the main folder off', async () => {
    await roots.add(other)
    await expect(roots.remove(main)).rejects.toThrow(/main folder/)
    expect(roots.view.roots).toHaveLength(2)
  })

  it('tells once that a folder went from the disk and once that it is back, and keeps it in the list', async () => {
    await roots.add(other)
    told.length = 0
    rmSync(other, { recursive: true })
    await roots.check()
    await roots.check()
    expect(told).toEqual([{ root: main, roots: [{ folder: main }, { folder: other, missing: true }] }])
    mkdirSync(other)
    await roots.check()
    expect(told.at(-1)).toEqual({ root: main, roots: [{ folder: main }, { folder: other }] })
  })
})

describe('how Even Keel is run on the machine', () => {
  it('is its command, its file in a checkout, or the Compose service', () => {
    expect(cliOf({ source: 'npm', root: '/usr/lib/node_modules/even-keel', container: false }, 'linux')).toBe('even-keel')
    expect(cliOf({ source: 'git', root: '/srv/even-keel', container: false }, 'linux')).toBe('node /srv/even-keel/dist/src/cli.js')
    expect(cliOf({ source: 'git', root: 'D:\\My repos\\even-keel', container: false }, 'win32')).toBe('node "D:\\My repos\\even-keel\\dist\\src\\cli.js"')
    expect(cliOf({ source: 'npm', root: '/app', container: true }, 'linux')).toBe('docker compose exec machine even-keel')
  })
})
