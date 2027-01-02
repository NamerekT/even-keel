import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { SessionMonitor } from './monitor.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

// EKR-278: a listing refused for minutes, asked every 3 s, filled the log with the same line.
it('logs a refused listing once when it starts and once when the folder is listed again', async () => {
  const homes: AccountHome[] = ['one', 'two'].map((key) => ({ key, dir: `/accounts/${key}`, global: false, agent: 'claude' }))
  const refused = new Set(['one', 'two'])
  const errors: string[] = []
  const lines: string[] = []
  const listed = vi.fn()
  monitor = new SessionMonitor({
    homes: () => homes,
    agentOf: () => ({
      sessions: async (home) => {
        if (refused.has(home.key)) throw new Error('the sign-in is due for renewal')
        return []
      },
      tail: () => {
        throw new Error('no session to follow')
      },
    }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => [], intervalMs: 1_000,
    onAgents: listed, onChange: () => {}, onError: (error) => errors.push((error as Error).message), log: (line) => lines.push(line),
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(errors).toEqual(['claude sessions in one: the sign-in is due for renewal', 'claude sessions in two: the sign-in is due for renewal'])
  expect(listed).not.toHaveBeenCalled()

  refused.clear()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(errors).toHaveLength(2)
  expect(lines).toEqual(['sessions: claude sessions in one are listed again after 6 s', 'sessions: claude sessions in two are listed again after 6 s'])
  expect(listed).toHaveBeenCalled()
})
