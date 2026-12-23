import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanFixture, fixture } from './service.fixture.js'
import { loadPackages } from './store.js'

afterEach(() => cleanFixture())

const chat = 'chat-123456abcdef'
const name = 'tools@example'
const pins = (file: string) => loadPackages(file)!.pins.project

async function installed() {
  const made = fixture()
  await made.packages.install(name)
  const id = loadPackages(made.file)!.packages[name]!.installs[0]!.id
  return { ...made, id }
}

describe('the packages of a session that change while it lives (BTN-2319)', () => {
  it('hands the servers of a package that is off over apart, and names them on or off', async () => {
    const { packages } = await installed()
    const on = packages.startOf('project', 'ABC-1', 'claude')
    expect(on.spare).toEqual([])
    packages.choose('project', name, 'off')
    const off = packages.startOf('project', 'ABC-1', 'claude')
    expect(off).toEqual({ mcp: [], spare: on.mcp, plugins: [] })
    expect(packages.setNow('project', 'ABC-1', 'claude').servers[name]).toEqual(on.mcp)
  })

  it('reads the set of a task and of a chat with its own choice, and moves no pin', async () => {
    const { packages, file, id } = await installed()
    packages.choose('project', name, 'off')
    packages.startOf('project', 'ABC-1', 'claude')
    packages.choose('project', name, 'on')
    expect(packages.setNow('project', 'ABC-1', 'claude').installs).toEqual({ [name]: id })
    expect(packages.setNow('project', chat, 'claude', { [name]: false }).installs).toEqual({})
    expect(packages.setNow('project', chat, 'claude', {}).installs).toEqual({ [name]: id })
    expect(pins(file)?.['ABC-1']).toBeUndefined()
    expect(pins(file)?.[chat]).toBeUndefined()
  })

  it('stays on the install the session has when a newer one is current', async () => {
    const { packages, plugin, id } = await installed()
    packages.holdChat('project', chat)
    plugin('2.0.0', 'issues')
    await packages.update(name)
    expect(packages.setNow('project', chat, 'claude', {}).installs).toEqual({ [name]: id })
  })

  it('pins what the live session took and keeps what its process still reads', async () => {
    const { packages, file, id } = await installed()
    packages.holdChat('project', chat, { [name]: false })
    packages.joinSet('project', chat, { [name]: id })
    expect(pins(file)![chat]).toEqual({ [name]: id })
    packages.joinSet('project', chat, {})
    expect(pins(file)![chat]).toEqual({ [name]: id })
    expect(packages.pinnedNames('project', chat)).toEqual([name])
  })

  it('gives a live session no install whose files are gone', async () => {
    const { packages, cache, file, id } = await installed()
    rmSync(join(cache, name, id), { recursive: true })
    expect(() => packages.joinSet('project', chat, { [name]: id })).toThrow()
    expect(pins(file)?.[chat]).toBeUndefined()
  })
})
