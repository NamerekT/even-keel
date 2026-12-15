import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanFixture, fixture } from './service.fixture.js'
import { loadPackages, savePackages } from './store.js'

afterEach(() => cleanFixture())

const chat = 'chat-123456abcdef'
const name = 'tools@example'
const install = (id: string) => ({
  id, version: '1.0.0', at: '2026-11-02T07:00:00.000Z', extras: true,
  servers: { tools: { entry: { command: 'node' }, npm: null } },
})

const ids = (file: string) => loadPackages(file)!.packages[name]!.installs.map((each) => each.id)
const pins = (file: string) => loadPackages(file)!.pins.project

/** A chat and the task ABC-1 on the first install, then an update that brings a second one. */
async function updated() {
  const made = fixture()
  const { packages, file, plugin } = made
  await packages.install(name)
  packages.startOf('project', 'ABC-1', 'claude')
  packages.holdChat('project', chat)
  const [first] = ids(file)
  plugin('2.0.0', 'issues')
  await packages.update(name)
  return { ...made, first: first!, second: ids(file).at(-1)! }
}

describe("a project chat's installs (EKR-215)", () => {
  it('stay with the chat when the last task on them is done', async () => {
    const { packages, file, cache, first, second } = await updated()
    packages.release('project', 'ABC-1')
    expect(ids(file)).toEqual([first, second])
    expect(pins(file)).toEqual({ [chat]: { [name]: first } })
    expect(existsSync(join(cache, name, first))).toBe(true)
  })

  it('go with the chat', async () => {
    const { packages, file, cache, first, second } = await updated()
    packages.release('project', 'ABC-1')
    packages.releaseChat(chat)
    expect(ids(file)).toEqual([second])
    expect(pins(file)).toBeUndefined()
    expect(existsSync(join(cache, name, first))).toBe(false)
  })

  it('are the current ones again at its next start, the old ones let go', async () => {
    const { packages, file, second } = await updated()
    packages.release('project', 'ABC-1')
    packages.holdChat('project', chat)
    expect(pins(file)).toEqual({ [chat]: { [name]: second } })
    expect(ids(file)).toEqual([second])
  })

  it('are not moved by a start only worked out', async () => {
    const { packages, file, first } = await updated()
    packages.chatStartOf('project', chat, 'claude')
    expect(pins(file)![chat]).toEqual({ [name]: first })
  })

  it("follow the chat's own choice over the set", async () => {
    const { packages, file } = await updated()
    packages.holdChat('project', chat, { [name]: false })
    expect(pins(file)).not.toHaveProperty(chat)
  })

  it('are held on the hub for a chat on a machine elsewhere', () => {
    const { file, cache, reload } = fixture()
    savePackages(file, {
      packages: { [name]: { kind: 'plugin', plugin: { name: 'tools', marketplace: 'example' }, default: true, settings: {}, installs: [install('old'), install('new')] } },
      projects: {},
      pins: { project: { 'ABC-1': { [name]: 'old' } } },
    })
    for (const id of ['old', 'new']) mkdirSync(join(cache, name, id, 'plugin'), { recursive: true })
    const packages = reload()
    const theirs = [{ project: 'project', task: chat }]
    packages.holdElsewhere({ project: { [chat]: { [name]: 'old' } } }, theirs)
    packages.release('project', 'ABC-1')
    expect(ids(file)).toEqual(['old', 'new'])
    packages.holdElsewhere({ project: {} }, theirs)
    expect(ids(file)).toEqual(['new'])
  })
})
