import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import { fail } from '../../../src/notice/notice.js'
import { fakeRunningCall } from './fakeChat.js'

/** How long the fake's command takes to end after the press. */
const END_MS = 2_000

const E2E = 'toolu_fake_bg_e2e'
const SERVER = 'toolu_fake_bg_server'
const TESTS = 'toolu_fake_running'

export interface FakeStop {
  /** The end of the feed: two commands in the background and, while the turn runs one, the turn's command. */
  lines: (at: (minutes: number) => string) => FeedLine[]
  commands: () => RunningCommand[]
  /** The tool line of the turn's command; `null` — none runs. */
  tool: () => string | null
  /** `session/command/stop`; `false` — another command. */
  command: (name: string, body: Record<string, unknown>) => boolean
}

/**
 * `?stop=on|stuck|refused` (BTN-2129): running commands of the working chats with "Stop the command". `on` — a pressed
 * one ends 2 s later and is marked in the feed, `stuck` — it goes on saying "Stopping…", `refused` — the service cannot
 * tell its process. With `waits` (`?chain=background`) the turn has ended and waits for the commands in the background.
 */
export function fakeStop(mode: string | null, waits: boolean): FakeStop | null {
  if (mode === null) return null
  const ended: FeedLine[] = []
  const running = new Map<string, RunningCommand>([
    [E2E, { tool: E2E, background: 'b1e2e' }],
    [SERVER, { tool: SERVER, background: 'b2web' }],
    ...(waits ? [] : [[TESTS, { tool: TESTS }] as const]),
  ])
  return {
    lines: (at) => [
      { at: at(1), kind: 'text', text: 'Поднимаю страницу и гоняю e2e в фоне, тесты цепочки — сразу.' },
      { at: at(0.9), kind: 'tool', text: 'Bash Start the page server', tool: SERVER, name: 'Bash', subject: 'Start the page server', detail: 'npm run dev:fake', took: 200 },
      { at: at(0.9), kind: 'tool', text: 'Read src/chain/order.ts', tool: 'toolu_fake_bg_read', name: 'Read', subject: 'C:\\repos\\example-project\\src\\chain\\order.ts' },
      { at: at(0.8), kind: 'tool', text: 'Bash Run the e2e tests in the background', tool: E2E, name: 'Bash', subject: 'Run the e2e tests in the background', detail: 'npm run test:e2e -- --reporter=dot', took: 200 },
      ...(waits ? [] : [{ at: at(0.3), kind: 'text', text: 'Пока они идут, проверяю порядок цепочки.' } as FeedLine, ...fakeRunningCall(at)]),
      ...ended,
    ],
    commands: () => [...running.values()],
    tool: () => (running.has(TESTS) ? 'Bash npx vitest run src/chain' : null),
    command: (name, body) => {
      if (name !== 'session/command/stop') return false
      if (mode === 'refused') throw fail('command.unclear', {})
      const tool = String(body.tool)
      if (mode !== 'stuck') {
        setTimeout(() => {
          if (!running.delete(tool)) return
          const at = new Date().toISOString()
          if (tool === TESTS) ended.push({ at, kind: 'failed', text: 'Exit code 1\n ✓ src/chain/order.test.ts (12 tests) 340ms', tool })
          ended.push({ at, kind: 'stopped', text: '', tool })
        }, END_MS)
      }
      return true
    },
  }
}
