import type { HeavyCall, LeakInside, LeakInsideQuery, RampPart, RampPartKind, ReadLines, RereadSession } from '../../../src/stats/leaks.js'
import type { StatsAnswer } from '../../../src/stats/model.js'

/** Calls of the fake feed (`fakeCalls`), and one that is not in it, as a subagent's. */
const CALLS = Array.from({ length: 10 }, (_, index) => `toolu_fake_c${index + 1}`)
const MISSING = 'toolu_fake_missing'
const LONG_COMMAND = 'npm test -- src/cart src/api src/checkout --reporter=dot --bail 1 > .temp/full.log 2>&1; grep -E "Duration|failed" .temp/full.log | tail -40'

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const part = (kind: RampPartKind, name: string, tokens: number, callId: string | null = null, lines: ReadLines = null): RampPart => ({ kind, name, lines, tokens, callId })

const RAMP: RampPart[] = [
  part('start', '', 41_200),
  part('file', 'src/cart/Cart.tsx', 34_000, CALLS[0], 'whole'),
  part('command', 'grep -rn "discount" src', 21_000, CALLS[3]),
  part('file', 'docs/checkout.md', 14_000, CALLS[7], 'whole'),
  part('file', 'src/cart/legacy.ts', 9_000, CALLS[0], { from: 1, to: 400 }),
  part('search', 'Grep applyDiscount', 5_600, CALLS[1]),
  part('command', LONG_COMMAND, 4_100, MISSING),
  part('rest', '', 3_300),
  part('file', 'src/api/client.ts', 2_700, CALLS[0], { from: 880, to: null }),
  ...Array.from({ length: 20 }, (_, index) => part(index % 2 === 0 ? 'command' : 'file', index % 2 === 0 ? `git show HEAD~${index}` : `src/cart/step-${index}.ts`, 2_000 - index * 80, CALLS[index % 10]!, index % 2 === 0 ? null : 'whole')),
]

/**
 * What is inside a row of a finding (BTN-2524). `?inside=` — `slow` never comes, `failed` breaks the read,
 * `compacted` tells a session compacted before its first edit, `few` one call and one session a row.
 */
export async function fakeLeakInside(mode: string | null, { of }: LeakInsideQuery, key: string, ran: string, gone: string): Promise<StatsAnswer<LeakInside>> {
  if (mode === 'slow') return new Promise(() => {})
  if (mode === 'failed') return { state: 'error', error: 'connect ETIMEDOUT 100.64.0.1:5432' }
  const few = <T>(rows: T[]): T[] => (mode === 'few' ? rows.slice(0, 1) : rows)
  if (of.finding === 'ramp') return { state: 'ok', data: { finding: 'ramp', files: 14, commands: 12, compacted: mode === 'compacted', parts: few(RAMP) } }
  const task = (number: number) => ({ sessionId: ran, task: `${key}-${number}`, title: 'Server frame' })
  if (of.finding === 'reread') {
    const rows: RereadSession[] = [
      { ...task(4), lines: 'whole', times: 21, callId: CALLS[0]! },
      { ...task(2), lines: { from: 1, to: 400 }, times: 17, callId: CALLS[0]! },
      { sessionId: gone, task: null, title: null, lines: { from: 880, to: null }, times: 14, callId: CALLS[7]! },
      { ...task(1), lines: null, times: 9, callId: MISSING },
    ]
    return { state: 'ok', data: { finding: 'reread', sessions: mode === 'few' ? 1 : 4, rows: few(rows) } }
  }
  const calls: HeavyCall[] = Array.from({ length: 42 }, (_, index) => ({
    ...(index === 2 ? { sessionId: gone, task: null, title: null } : task((index % 6) + 1)),
    callId: index === 0 ? CALLS[6]! : index === 1 ? MISSING : CALLS[index % 10]!,
    at: minutesAgo(90 + index * 700),
    tokens: 61_800 - index * 900,
  }))
  return { state: 'ok', data: { finding: 'heavy', sessions: mode === 'few' ? 1 : 12, calls: few(calls) } }
}
