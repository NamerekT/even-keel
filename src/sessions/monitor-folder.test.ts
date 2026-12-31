import { describe, expect, it, vi } from 'vitest'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

describe("a session's account folder in its view (BTN-2116)", () => {
  it('is told while the folder shows no e-mail and left out once it does', async () => {
    let email: string | null = null
    const entry: AgentEntry = { sessionId: 's1', name: 'ABC-1', account: 'work', cwd: '/repo', kind: 'sdk', startedAt: Date.now(), resting: true, status: 'idle' }
    const summary = new TranscriptFold().summary()
    const monitor = new SessionMonitor({
      homes: () => [{ key: 'work', dir: '/account', global: false, agent: 'claude' }],
      emailOf: () => email, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 60_000,
      agentOf: () => ({ sessions: async () => [entry], tail: () => ({ path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }) }),
      onAgents: () => {}, onChange: () => {}, onError: (error) => { throw error },
    })
    monitor.start()
    try {
      await vi.waitFor(() => expect(monitor.views()).toHaveLength(1))
      expect(monitor.views()[0]).toMatchObject({ account: null, folder: 'work' })
      email = 'john.doe@example.com'
      expect(monitor.views()[0]).toMatchObject({ account: 'john.doe@example.com' })
      expect(monitor.views()[0]).not.toHaveProperty('folder')
      summary.apiError = { kind: 'plan', text: 'refused', at: '2026-12-30T05:20:00.000Z' }
      expect(monitor.views()[0]).toMatchObject({ apiErrorKind: 'plan', apiErrorAt: '2026-12-30T05:20:00.000Z' })
      // A failed launch is told apart from one written to since by the time of its error (BTN-2734).
      for (const kind of ['model', 'error'] as const) {
        summary.apiError = { kind, text: 'refused', at: '2026-12-30T05:30:00.000Z' }
        expect(monitor.views()[0]).toMatchObject({ apiErrorKind: kind, apiErrorAt: '2026-12-30T05:30:00.000Z' })
      }
    } finally { await monitor.stop() }
  })
})
