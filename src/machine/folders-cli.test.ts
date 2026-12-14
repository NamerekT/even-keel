import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONTROL_FILE, newKey, readControl, removeControl, writeControl } from './control.js'
import { addFolder, keepLinkRoots, type FoldersDeps } from './folders-cli.js'
import { HookReceiver } from './hook-receiver.js'
import { readLinkFile, statusLines, writeLinkFile } from './join.js'
import type { RootAdded } from './roots.js'

const LINK = { hub: 'https://hub.example.com:4749', machine: 'machine-1', root: '/home/example/projects', joinedAt: 0 }

describe('even-keel folders add', () => {
  let stateDir: string
  let receiver: HookReceiver | undefined

  beforeEach(() => {
    stateDir = mkdtempSync(join(tmpdir(), 'ek-folders-'))
  })
  afterEach(async () => {
    await receiver?.close()
    receiver = undefined
    rmSync(stateDir, { recursive: true, force: true })
  })

  const deps = (overrides: Partial<FoldersDeps> = {}): FoldersDeps => ({
    stateDir,
    cwd: stateDir,
    serviceRuns: async () => false,
    control: () => readControl(stateDir),
    addHere: async (folder) => ({ folder, added: true }),
    ...overrides,
  })

  /** The machine's service as the command reaches it. */
  const serve = async (add: (folder: string) => Promise<RootAdded>): Promise<number> => {
    const key = newKey()
    receiver = new HookReceiver({ forward: async () => undefined, account: () => null, folders: { key, add }, log: () => {} })
    const { port } = await receiver.start(0)
    writeControl(stateDir, { port, key })
    return port
  }

  it('asks the running service, with the path made whole from the folder the command runs in', async () => {
    writeLinkFile(stateDir, LINK)
    const asked: string[] = []
    await serve(async (folder) => (asked.push(folder), { folder, added: true }))
    const lines = await addFolder('second', deps({ serviceRuns: async () => true, addHere: () => Promise.reject(new Error('the service owns the database')) }))
    expect(asked).toEqual([resolve(stateDir, 'second')])
    expect(lines).toEqual([expect.stringContaining('is a folder of projects of this machine now'), expect.stringContaining('at once')])
  })

  it('adds it by itself while the service is stopped', async () => {
    writeLinkFile(stateDir, LINK)
    expect(await addFolder('second', deps())).toEqual([expect.stringContaining(resolve(stateDir, 'second')), expect.stringContaining('when the service starts')])
  })

  it('says that the folder is available already, or is not there', async () => {
    writeLinkFile(stateDir, LINK)
    expect(await addFolder('a', deps({ addHere: async (folder) => ({ folder, inside: '/home/example/projects' }) }))).toEqual([expect.stringContaining('available already')])
    expect(await addFolder('a', deps({ addHere: async (folder) => ({ folder, inside: folder }) }))).toEqual([expect.stringMatching(/of this machine already$/)])
    expect(await addFolder('a', deps({ addHere: async (folder) => ({ folder, refused: 'missing' }) }))).toMatch(/^not added: there is no folder/)
  })

  it('refuses on an installation that is no machine, and says when the service cannot be reached', async () => {
    expect(await addFolder('a', deps())).toMatch(/no machine of a hub/)
    writeLinkFile(stateDir, LINK)
    expect(await addFolder('a', deps({ serviceRuns: async () => true }))).toMatch(/try again in a minute/)
    writeControl(stateDir, { port: 1, key: 'stale' })
    expect(await addFolder('a', deps({ serviceRuns: async () => true }))).toMatch(/did not answer/)
    removeControl(stateDir)
    expect(readControl(stateDir)).toBeUndefined()
    expect(CONTROL_FILE).toBe('machine-control.json')
  })

  it('takes no folder from a process without the key', async () => {
    const asked: string[] = []
    const port = await serve(async (folder) => (asked.push(folder), { folder, added: true }))
    const send = (headers: Record<string, string>, body = JSON.stringify({ folder: stateDir })) => fetch(`http://127.0.0.1:${port}/api/folders`, { method: 'POST', headers, body })
    expect((await send({})).status).toBe(403)
    expect((await send({ 'x-even-keel-key': 'wrong' })).status).toBe(403)
    const { key } = readControl(stateDir)!
    expect((await send({ 'x-even-keel-key': key }, '{}')).status).toBe(400)
    expect(asked).toEqual([])
    expect((await send({ 'x-even-keel-key': key })).status).toBe(200)
  })

  it('status prints every folder, the main one marked and a missing one noted; the one folder of an older file', () => {
    writeLinkFile(stateDir, LINK)
    expect(statusLines(readLinkFile(stateDir), 0)).toContain('  folder of projects: /home/example/projects')
    keepLinkRoots(stateDir, { root: '/mnt/second', roots: [{ folder: '/home/example/projects', missing: true }, { folder: '/mnt/second' }] })
    const lines = statusLines(readLinkFile(stateDir), 0)
    const at = lines.indexOf('  folders of projects:')
    expect(lines.slice(at, at + 3)).toEqual([
      '  folders of projects:',
      '    /home/example/projects (not on the disk now)',
      '    /mnt/second (main)',
    ])
  })
})
