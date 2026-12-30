import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteTokenRefused, readLongToken, writeLongToken } from '../account/longToken.js'
import type { SessionMonitorOptions } from '../sessions/monitor.js'
import type { SessionView } from '../state.js'
import { wireMonitor } from './accounts.js'

const captured = vi.hoisted(() => ({ options: null as SessionMonitorOptions | null }))
vi.mock('../sessions/monitor.js', () => ({ SessionMonitor: class {
  constructor(options: SessionMonitorOptions) { captured.options = options }
} }))
vi.mock('../sessions/mailRelay.js', () => ({ settleMail: vi.fn() }))

const TOKEN = 'sk-ant-oat01-fake-fake-fake-fake-fake'

describe('a refused sign-in observed by the service (BTN-2709)', () => {
  let dir: string
  const planRefused = vi.fn()

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-refusal-'))
    planRefused.mockClear()
    const ctx = {
      sessions: [], agents: [{ sessionId: 'refused-session', account: 'spare' }],
      account: { tokenRefused: (_key: string, at: string) => noteTokenRefused(dir, at), planRefused },
      logStartupDialogs: vi.fn(), machineChanged: vi.fn(),
      writes: { add: vi.fn() }, tell: { record: vi.fn(async () => {}) },
    } as unknown as Parameters<typeof wireMonitor>[0]
    wireMonitor(ctx)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const view = (apiErrorKind: 'auth' | 'plan', apiErrorAt: string, lastActivityAt = apiErrorAt) =>
    ({ sessionId: 'refused-session', apiErrorKind, apiError: 'Please run /login', apiErrorAt, lastActivityAt }) as SessionView

  it('leaves a new token alone while the session still ends on the refusal of the old one', () => {
    writeLongToken(dir, TOKEN, new Date('2026-12-30T05:24:13.842Z'))
    captured.options!.onChange([view('auth', '2026-12-30T05:20:00.000Z')])
    expect(readLongToken(dir)?.refusedAt).toBeUndefined()

    captured.options!.onChange([view('auth', '2026-12-30T05:30:00.000Z')])
    expect(readLongToken(dir)?.refusedAt).toBe('2026-12-30T05:30:00.000Z')
  })

  it('tells a refused plan by the time of the refusal, not of the last line', () => {
    captured.options!.onChange([view('plan', '2026-12-30T05:20:00.000Z', '2026-12-30T05:40:00.000Z')])
    expect(planRefused).toHaveBeenCalledExactlyOnceWith('spare', '2026-12-30T05:20:00.000Z')
  })
})
