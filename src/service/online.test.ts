import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { assembleOnline } from './machine-bootstrap.js'

const HOUR = 3_600_000

function onlineOf({ up = true, steady = false, expiresIn = -HOUR }: { up?: boolean; steady?: boolean; expiresIn?: number }) {
  const asked: string[] = []
  const online = assembleOnline({
    reach: { up: async () => up },
    homes: { times: () => ({ accessExpiresAt: Date.now() + expiresIn, loginExpiresAt: null, erased: false }), apiKeyOf: () => null },
    claudeSignIn: {
      ready: async () => {
        asked.push('steady')
        return steady
      },
    },
  } as unknown as Parameters<typeof assembleOnline>[0])
  return { asked, online: (agent = 'claude') => online({ key: 'work', dir: '/accounts/work', global: false, agent } as AccountHome) }
}

describe('assembleOnline', () => {
  it('holds a Claude folder whose sign-in is due for renewal until the connection to the sign-in host holds', async () => {
    expect(await onlineOf({ steady: false }).online()).toBe(false)
    expect(await onlineOf({ steady: true }).online()).toBe(true)
  })

  it('asks nothing more for a fresh sign-in, another agent or a network that is down', async () => {
    const fresh = onlineOf({ expiresIn: HOUR })
    expect(await fresh.online()).toBe(true)
    const codex = onlineOf({})
    expect(await codex.online('codex')).toBe(true)
    const down = onlineOf({ up: false })
    expect(await down.online()).toBe(false)
    expect([fresh.asked, codex.asked, down.asked]).toEqual([[], [], []])
  })
})
