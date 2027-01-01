import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PackagesFile } from '../packages/model.js'
import { savePackages } from '../packages/store.js'
import { wirePackageHub } from './account-packages.js'
import type { AccountsContext } from './accounts.js'

const server = { entry: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } } }
const catalogOf = (...installs: string[]) => ({
  packages: { 'tools@example': { kind: 'plugin', settings: {}, installs: installs.map((id) => ({ id, servers: { tools: server } })) } },
  projects: {}, pins: {},
}) as unknown as PackagesFile

describe("the hub's routes between briefs (BTN-2811)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-hub-routes-'))
    savePackages(join(dir, 'packages.json'), catalogOf('first'))
    vi.stubEnv('EXAMPLE_TOKEN', undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })

  function wired() {
    const asked: Record<string, string> = {}
    const live = {
      config: { projects: { one: dir }, trackers: { one: 'huly' }, feeds: {}, settings: {}, protection: { disabled: [] as string[] } },
      profiles: { profiles: [] as unknown[], links: {} },
    }
    const ctx = {
      stateDir: dir,
      configStore: { get current() { return live.config } },
      profiles: { current: () => live.profiles, gateway: () => undefined },
      profileKindsOf: {},
      keptSecrets: { poolKeys: () => ({ ...asked }) },
    } as unknown as AccountsContext
    return { hub: wirePackageHub(ctx), asked, live }
  }

  it('works the answer out once for briefs with nothing changed between them', () => {
    const { hub } = wired()
    expect(hub.owned()).toBe(hub.owned())
  })

  it.each<[string, (parts: ReturnType<typeof wired>) => void, number]>([
    ['a key a session asked for', ({ asked }) => { asked.EXAMPLE_TOKEN = 'fake-asked-key' }, 1],
    ['a variable of the environment', () => void vi.stubEnv('EXAMPLE_TOKEN', 'fake-env-key'), 1],
    ['a profile', ({ live }) => { live.profiles = { profiles: [{ id: 'p', kind: 'example', isDefault: true, values: { EXAMPLE_TOKEN: 'fake-profile-key' } }], links: {} } }, 1],
    ['a project', ({ asked, live }) => {
      asked.EXAMPLE_TOKEN = 'fake-asked-key'
      live.config = { ...live.config, projects: { one: dir, two: dir } as { one: string }, trackers: { one: 'huly', two: 'huly' } as { one: string } }
    }, 2],
    ['a package', ({ asked }) => {
      asked.EXAMPLE_TOKEN = 'fake-asked-key'
      savePackages(join(dir, 'packages.json'), catalogOf('first', 'second'))
    }, 2],
  ])('shows %s in the next brief', (_what, change, routes) => {
    const parts = wired()
    expect(parts.hub.owned().routes).toEqual([])
    change(parts)
    expect(parts.hub.owned().routes).toHaveLength(routes)
  })
})
