import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearDeadLocks } from './locks.js'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-locks-'))
  dirs.push(dir)
  return dir
}

function lock(dir: string, name: string, meta: string | undefined): string {
  const path = join(dir, 'state', 'opencode', 'locks', `${name}.lock`)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'heartbeat'), '')
  if (meta !== undefined) writeFileSync(join(path, 'meta.json'), meta)
  return path
}

const owner = (pid: number, hostname = 'box') => JSON.stringify({ token: 't', pid, hostname, createdAt: '2026-12-01T21:01:01.576Z' })

describe('clearDeadLocks', () => {
  it('removes a lock whose owner died on this machine, so the next launch does not wait for it to go stale (BTN-1987)', () => {
    const dir = home()
    const dead = lock(dir, 'a', owner(41))
    clearDeadLocks(dir, { host: 'box', alive: () => false })
    expect(existsSync(dead)).toBe(false)
  })

  it('keeps a lock of a live owner', () => {
    const dir = home()
    const live = lock(dir, 'a', owner(42))
    clearDeadLocks(dir, { host: 'box', alive: (pid) => pid === 42 })
    expect(existsSync(live)).toBe(true)
  })

  it('keeps a lock of another machine, whose pids say nothing here', () => {
    const dir = home()
    const other = lock(dir, 'a', owner(41, 'elsewhere'))
    clearDeadLocks(dir, { host: 'box', alive: () => false })
    expect(existsSync(other)).toBe(true)
  })

  it('keeps a lock with no owner written yet or one it cannot read', () => {
    const dir = home()
    const fresh = lock(dir, 'a', undefined)
    const broken = lock(dir, 'b', '{')
    clearDeadLocks(dir, { host: 'box', alive: () => false })
    expect([existsSync(fresh), existsSync(broken)]).toEqual([true, true])
  })

  it('does nothing in a folder with no locks', () => {
    expect(() => clearDeadLocks(home(), { host: 'box', alive: () => false })).not.toThrow()
  })
})
