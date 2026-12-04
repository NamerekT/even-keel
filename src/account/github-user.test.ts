import { describe, expect, it, vi } from 'vitest'
import { GithubUsers } from './github-user.js'

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function setup(reply: (url: string, init?: RequestInit) => Response) {
  let now = 0
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => reply(String(url), init))
  const users = new GithubUsers({ timeoutMs: 1000, fetch: fetchImpl as unknown as typeof fetch, now: () => now })
  return { users, fetchImpl, later: (ms: number) => { now += ms } }
}

describe('GithubUsers', () => {
  it("reads a token's numeric user id from /user once, not on every comparison", async () => {
    const { users, fetchImpl } = setup(() => answer(200, { id: 1234567, login: 'johndoe' }))
    expect(await users.idOf({ token: 'gho_example' })).toBe('1234567')
    expect(await users.idOf({ token: 'gho_example' })).toBe('1234567')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('https://api.github.com/user')
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer gho_example')
  })

  it('asks again for a new token: two sign-ins of one GitHub user give one id', async () => {
    const { users, fetchImpl } = setup(() => answer(200, { id: 42 }))
    expect(await users.idOf({ token: 'gho_first' })).toBe('42')
    expect(await users.idOf({ token: 'fake-second-token' })).toBe('42')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('reads a login of the CLI sign-in through the public /users/<login>, with no token', async () => {
    const { users, fetchImpl } = setup(() => answer(200, { id: 7 }))
    expect(await users.idOf({ login: 'JohnDoe' })).toBe('7')
    expect(await users.idOf({ login: 'johndoe' })).toBe('7')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('https://api.github.com/users/JohnDoe')
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('shares one request between concurrent asks', async () => {
    const { users, fetchImpl } = setup(() => answer(200, { id: 5 }))
    expect(await Promise.all([users.idOf({ token: 'gho_example' }), users.idOf({ token: 'gho_example' })])).toEqual(['5', '5'])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('tells nothing for a refused token, an unreadable answer or a failed request, and waits before asking again', async () => {
    let reply: () => Response = () => answer(401, { message: 'Bad credentials' })
    const { users, fetchImpl, later } = setup(() => reply())
    expect(await users.idOf({ token: 'gho_example' })).toBeUndefined()
    expect(await users.idOf({ token: 'gho_example' })).toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    reply = () => answer(200, { id: 'not a number' })
    later(15 * 60_000)
    expect(await users.idOf({ token: 'gho_example' })).toBeUndefined()
    reply = () => { throw new Error('offline') }
    later(15 * 60_000)
    expect(await users.idOf({ token: 'gho_example' })).toBeUndefined()
    reply = () => answer(200, { id: 9 })
    later(15 * 60_000)
    expect(await users.idOf({ token: 'gho_example' })).toBe('9')
    expect(fetchImpl).toHaveBeenCalledTimes(4)
  })
})
