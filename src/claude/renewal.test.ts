import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { refreshFailures, watchRenewal } from './renewal.js'

const HOUR = 3_600_000
const NOW = Date.parse('2026-01-02T12:00:00.000Z')

const credentials = (accessToken: string, refreshToken: string, expiresAt: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken, refreshToken, expiresAt, refreshTokenExpiresAt: NOW + 500 * HOUR } })

async function folder(expiresAt: number | null) {
  const dir = await mkdtemp(join(tmpdir(), 'even-keel-renewal-'))
  const file = join(dir, '.credentials.json')
  if (expiresAt !== null) await writeFile(file, credentials('fake-a', 'fake-r', expiresAt))
  const lines: string[] = []
  const seen: string[][] = []
  const watch = (call: (debugFile: string | undefined) => Promise<void>) =>
    watchRenewal({ dir, key: 'work', args: ['-p', '/usage', '--verbose'], log: (line) => lines.push(line), now: () => NOW, uptimeS: () => 14.4 }, async (extra) => {
      seen.push(extra)
      await call(extra[1])
    })
  return { dir, file, lines, seen, watch }
}

describe('watchRenewal', () => {
  it('names the call that lost the sign-in and what each refresh request failed with', async () => {
    const { file, lines, seen, watch } = await folder(NOW - 9.5 * HOUR)
    await watch(async (debugFile) => {
      await writeFile(
        debugFile!,
        [
          '2026-01-02T12:00:01.000Z [DEBUG] [init] starting',
          '2026-01-02T12:00:01.100Z [ERROR] OAuth refresh failed (expected): socket hang up',
          '2026-01-02T12:00:01.500Z [ERROR] OAuth refresh failed (expected): Request failed with status code 400',
        ].join('\n'),
      )
      await writeFile(file, credentials('', '', 0))
    })
    expect(lines).toEqual([
      'account: work: tokens emptied during `claude -p /usage`, started 14 s after the service, access expired 9.5 h before; refresh failures: socket hang up at 2026-01-02T12:00:01.100Z, Request failed with status code 400 at 2026-01-02T12:00:01.500Z',
    ])
    expect(seen[0]![0]).toBe('--debug-file')
    expect(existsSync(seen[0]![1]!)).toBe(false)
  })

  it('names the call that renewed the tokens', async () => {
    const { file, lines, watch } = await folder(NOW + 60_000)
    await watch(() => writeFile(file, credentials('fake-b', 'fake-s', NOW + 8 * HOUR)))
    expect(lines).toEqual(['account: work: tokens renewed during `claude -p /usage`, started 14 s after the service, access still valid; refresh failures: none'])
  })

  it('tells of a failed refresh that left the tokens as they were', async () => {
    const { lines, watch } = await folder(NOW - HOUR)
    await watch((debugFile) => writeFile(debugFile!, '2026-01-02T12:00:01.100Z [ERROR] OAuth refresh failed (expected): socket hang up'))
    expect(lines).toEqual([
      'account: work: tokens not renewed during `claude -p /usage`, started 14 s after the service, access expired 1.0 h before; refresh failures: socket hang up at 2026-01-02T12:00:01.100Z',
    ])
  })

  it('is silent when a call on a good access token neither asked for new tokens nor changed them', async () => {
    const { lines, watch } = await folder(NOW + 60_000)
    await watch(async () => {})
    expect(lines).toEqual([])
  })

  it('tells of a call that ended on an expired access token with no new one', async () => {
    const { lines, watch } = await folder(NOW - HOUR)
    await watch(async () => {})
    expect(lines).toEqual([
      'account: work: tokens not renewed during `claude -p /usage`, started 14 s after the service, access expired 1.0 h before; refresh failures: none',
    ])
  })

  it('waits before a call that may renew, and only then, even when the wait fails', async () => {
    const order: string[] = []
    const { dir } = await folder(NOW - HOUR)
    const base = { dir, key: 'work', args: ['agents', '--json'], log: () => {}, now: () => NOW, uptimeS: () => 14 }
    const settle = async () => {
      order.push('settle')
      throw new Error('fake')
    }
    await watchRenewal({ ...base, settle }, async () => void order.push('call'))
    const fresh = await folder(NOW + HOUR)
    await watchRenewal({ ...base, dir: fresh.dir, settle }, async () => void order.push('fresh call'))
    expect(order).toEqual(['settle', 'call', 'fresh call'])
  })

  it('takes the call as an ordinary one when the tokens were renewed during the wait', async () => {
    const { dir, file, lines } = await folder(NOW - HOUR)
    const seen: string[][] = []
    const settle = async () => {
      await writeFile(file, credentials('fake-b', 'fake-s', NOW + 8 * HOUR))
      return false
    }
    await watchRenewal({ dir, key: 'work', args: ['agents'], log: (line) => lines.push(line), now: () => NOW, settle }, async (extra) => void seen.push(extra))
    expect(seen).toEqual([[]])
    expect(lines).toEqual([])
  })

  it('does not wait in a folder with nothing to renew by: its sign-in is over or has no refresh token', async () => {
    const { dir, file, seen } = await folder(NOW - 800 * HOUR)
    const over = (refreshToken: string, refreshTokenExpiresAt: number) =>
      writeFile(file, JSON.stringify({ claudeAiOauth: { accessToken: 'fake-a', refreshToken, expiresAt: NOW - 800 * HOUR, refreshTokenExpiresAt } }))
    const call = () => watchRenewal({ dir, key: 'work', args: ['agents'], log: () => {}, now: () => NOW, settle: async () => false }, async (extra) => void seen.push(extra))
    await over('fake-r', NOW - HOUR)
    await call()
    await over('', NOW + HOUR)
    await call()
    expect(seen).toHaveLength(2)
  })

  it('does not make the call when the wait says not now', async () => {
    const { dir, seen } = await folder(NOW - HOUR)
    const call = watchRenewal({ dir, key: 'work', args: ['agents'], log: () => {}, now: () => NOW, settle: async () => false }, async (extra) => void seen.push(extra))
    await expect(call).rejects.toThrow('comes and goes')
    expect(seen).toEqual([])
  })

  it('leaves alone a call with a fresh access token, without tokens or without the file', async () => {
    for (const expiresAt of [NOW + HOUR, null]) {
      const { lines, seen, watch } = await folder(expiresAt)
      await watch(async () => {})
      expect(seen).toEqual([[]])
      expect(lines).toEqual([])
    }
    const { file, seen, watch } = await folder(NOW - HOUR)
    await writeFile(file, credentials('', '', NOW - HOUR))
    await watch(async () => {})
    expect(seen).toEqual([[]])
  })
})

describe('refreshFailures', () => {
  it('keeps no long run of characters that could be a token, and only the first lines', () => {
    const text = `2026-01-02T12:00:01.100Z [ERROR] OAuth refresh failed (expected): refused fake-refresh-0123456789-0123456789-0123456789\r\n`
    expect(refreshFailures(text)).toEqual(['refused … at 2026-01-02T12:00:01.100Z'])
    expect(refreshFailures(text.repeat(30))).toHaveLength(5)
  })
})
