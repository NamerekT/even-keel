import { afterEach, describe, expect, it } from 'vitest'
import { Packages } from '../packages/service.js'
import { cleanFixture, fixture } from '../packages/service.fixture.js'
import { StartedPackages } from '../packages/started.js'
import { savePackages } from '../packages/store.js'
import { namedFilesOf, unshownOfChats } from './unshown.js'

const BROWSER = 'browser@even-keel'
const CHAT = 'chat-0a1b2c3d4e5f'
const PAGE = { path: '/work/a.html', file: 'a.html' }

afterEach(cleanFixture)

/** The project has the browser on; a chat's session and a chain's one were started there. */
function setup() {
  const { deps, file } = fixture()
  savePackages(file, {
    packages: { [BROWSER]: { kind: 'plugin', plugin: { name: 'browser', marketplace: 'even-keel' }, default: false, settings: {}, installs: [{ id: 'b1', version: '1.0.0', at: '2026-01-01T00:00:00.000Z', servers: {}, extras: true }] } },
    projects: { project: { on: [BROWSER], off: [], settings: {} } },
    pins: {},
  })
  const packages = new Packages(deps)
  const started = new StartedPackages()
  started.record('session', 'project', CHAT, [BROWSER])
  started.record('chain', 'project', 'ABC-1', [BROWSER])
  const asked: unknown[] = []
  const answer = unshownOfChats(started, () => packages, async (caller) => (asked.push(caller), [PAGE]))
  return { packages, started, asked, ask: (sessionId = 'session') => answer(sessionId, [PAGE.path]) }
}

describe('unshownOfChats', () => {
  it("answers a project chat's session alone (BTN-2574)", async () => {
    const { ask, asked } = setup()
    expect(await ask()).toEqual([PAGE])
    expect(asked).toEqual([{ project: 'project', chat: CHAT }])
    expect(await ask('chain')).toEqual([])
    expect(await ask('unknown')).toEqual([])
  })

  it('names nothing while the chat has the package off, and again once it is back on (BTN-2577)', async () => {
    const { ask, asked, started } = setup()
    started.choose(CHAT, { [BROWSER]: false })
    expect(await ask()).toEqual([])
    expect(asked).toEqual([])
    started.choose(CHAT, {})
    expect(await ask()).toEqual([PAGE])
  })

  it("follows the project's switch and the chat's own choice over it (BTN-2577)", async () => {
    const { ask, packages, started } = setup()
    packages.choose('project', BROWSER, 'off')
    expect(await ask()).toEqual([])
    started.choose(CHAT, { [BROWSER]: true })
    expect(await ask()).toEqual([PAGE])
  })
})

describe('namedFilesOf', () => {
  it('takes a list of paths, and nothing else', () => {
    expect(namedFilesOf({ files: ['/a.html'] })).toEqual(['/a.html'])
    for (const body of [null, {}, { files: 'a.html' }, { files: [1] }, { files: Array(51).fill('a.html') }]) expect(namedFilesOf(body)).toBeUndefined()
  })
})
