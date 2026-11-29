import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROTECTION, PROTECTION_GROUPS } from '../sessions/protection.js'
import { sessionConfig } from './cli.js'
import { openCodeEnv, USER_XDG } from './home.js'
import { server } from './user-env-plugin.js'

async function commandEnv(processEnv: NodeJS.ProcessEnv): Promise<Record<string, string | undefined>> {
  for (const [name, value] of Object.entries(processEnv)) vi.stubEnv(name, value)
  const hooks = await server()
  const output = { env: {} as Record<string, string | undefined> }
  await hooks['shell.env']({ cwd: '/work' }, output)
  return { ...processEnv, ...output.env }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("the session commands' environment", () => {
  it("gives a shell command the user's XDG folders back and drops the ones the user had not set", async () => {
    const opencode = openCodeEnv({ PATH: '/bin', XDG_CONFIG_HOME: '/home/john/.xdg', XDG_DATA_HOME: undefined }, '/accounts/zen')
    const env = await commandEnv(opencode)
    expect(env.XDG_CONFIG_HOME).toBe('/home/john/.xdg')
    for (const name of ['XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) {
      expect(env).toHaveProperty(name)
      expect(env[name]).toBeUndefined()
    }
    expect(env[USER_XDG]).toBeUndefined()
    expect(env.PATH).toBe('/bin')
  })

  it('leaves the environment alone when OpenCode was not started by Even Keel', async () => {
    vi.stubEnv(USER_XDG, undefined)
    const env = await commandEnv({ XDG_CONFIG_HOME: '/accounts/zen/config' })
    expect(env.XDG_CONFIG_HOME).toBe('/accounts/zen/config')
  })

  it('is loaded into every chain session', () => {
    for (const config of [sessionConfig({}, [], []), sessionConfig({ protection: { ...DEFAULT_PROTECTION, disabled: [...PROTECTION_GROUPS] } }, [], [])]) {
      const plugins: unknown[] = JSON.parse(config).plugin
      expect(plugins.filter((plugin) => typeof plugin === 'string' && /\/opencode\/user-env-plugin\.(ts|js)$/.test(plugin))).toHaveLength(1)
    }
  })
})
