import { describe, expect, it, vi } from 'vitest'
import { routeOf } from '../packages/launch.js'
import { EXEC_ENV, RUN_KEY_ENV } from './exec.js'
import { mintRunKey, newRunKeySecret, readRunKey, runKeyEnv, SECRETS_PACKAGE } from './run-key.js'
import { useSecret } from './use.js'

const P = '11111111-1111-4111-8111-111111111111'
const task = { project: P, task: 'ABC-7', chat: null }
const chat = { project: P, task: null, chat: 'chat-1' }
const secret = newRunKeySecret()

describe('the launch key (BTN-2077)', () => {
  it("names its task's or chat's session, a new key on every launch", () => {
    const one = mintRunKey(secret, task)
    expect(readRunKey(secret, one)).toEqual(task)
    expect(readRunKey(secret, mintRunKey(secret, chat))).toEqual(chat)
    expect(mintRunKey(secret, task)).not.toBe(one)
  })

  it('is not read when changed, signed with another secret or not a key at all', () => {
    const key = mintRunKey(secret, task)
    const [prefix, , signature] = key.split('.')
    const forged = Buffer.from(JSON.stringify({ p: P, t: 'ABC-8', n: 'x' })).toString('base64url')
    expect(readRunKey(secret, `${prefix}.${forged}.${signature}`)).toBeNull()
    expect(readRunKey(newRunKeySecret(), key)).toBeNull()
    expect(readRunKey(secret, 'nonsense')).toBeNull()
    expect(readRunKey(secret, `${key}.more`)).toBeNull()
  })

  it('goes into the environment only of a session the secrets package reaches, once the brief named the secret', () => {
    const route = (name: string, server: string) => [{ name: server, plugin: null, url: `http://127.0.0.1:4748${routeOf(P, name, 'i1', server)}?task=ABC-7` }]
    const env = runKeyEnv(route(SECRETS_PACKAGE, 'secrets'), task, secret)
    expect(readRunKey(secret, env![RUN_KEY_ENV]!)).toEqual(task)
    expect(env![EXEC_ENV]).toMatch(/ek-secret\.js$/)
    expect(runKeyEnv(route('tally@even-keel', 'tally'), task, secret)).toBeUndefined()
    expect(runKeyEnv(undefined, task, secret)).toBeUndefined()
    expect(runKeyEnv(route(SECRETS_PACKAGE, 'secrets'), task, undefined)).toBeUndefined()
  })
})

describe("the hub's answer to ek-secret (BTN-2077)", () => {
  const kept = { valueFor: vi.fn(async (owner: { task: string | null }, name: string) => (owner.task === 'ABC-7' && name === 'api-key' ? 'v4lue' : undefined)) }

  it('gives the value its session may use and logs only the name', async () => {
    const used = vi.fn()
    expect(await useSecret({ secret, kept, used }, { key: mintRunKey(secret, task), name: 'api-key' })).toEqual({ status: 200, body: { value: 'v4lue' } })
    expect(used).toHaveBeenCalledWith(task, 'api-key')
  })

  it('refuses a name not given, a key not its own and a body without both', async () => {
    const used = vi.fn()
    const deps = { secret, kept, used }
    expect((await useSecret(deps, { key: mintRunKey(secret, task), name: 'other' })).status).toBe(404)
    expect((await useSecret(deps, { key: mintRunKey(newRunKeySecret(), task), name: 'api-key' })).status).toBe(403)
    expect((await useSecret(deps, { name: 'api-key' })).status).toBe(400)
    expect((await useSecret(deps, { key: mintRunKey(secret, task), name: '../x' })).status).toBe(400)
    expect((await useSecret(deps, null)).status).toBe(400)
    expect(used).not.toHaveBeenCalled()
  })
})
