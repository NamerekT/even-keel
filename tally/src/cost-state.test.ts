import { expect, it } from 'vitest'
import { emptyCostStateRows, noteCostState } from './cost-state.js'

const costState = (sessionId: string, cost: number, duration: number, extra: Record<string, unknown> = {}) => ({
  type: 'cost-state',
  sessionId,
  totalCostUSD: cost,
  totalAPIDuration: 4000,
  totalAPIDurationWithoutRetries: 3500,
  totalToolDuration: 2000,
  totalLinesAdded: 12,
  totalLinesRemoved: 3,
  totalDuration: duration,
  startTime: 1797547628433,
  modelUsage: {
    'claude-opus-5-5': {
      inputTokens: 10, outputTokens: 200, thinkingTokens: 50, cacheReadInputTokens: 9000, cacheCreationInputTokens: 700,
      cacheCreationEphemeral5mInputTokens: 0, cacheCreationEphemeral1hInputTokens: 700, webSearchRequests: 1, costUSD: cost,
    },
  },
  hasUnknownModelCost: false,
  ...extra,
})

it('keeps the totals and each model of a cost-state row', () => {
  const rows = emptyCostStateRows()
  noteCostState(rows, costState('s1', 1.5, 9000))
  expect([...rows.sessionCosts.values()]).toEqual([{
    sessionId: 's1', started: '2026-12-17T22:47:08.433Z', costUsd: 1.5, apiMs: 4000, apiMsWithoutRetries: 3500, toolMs: 2000,
    durationMs: 9000, linesAdded: 12, linesRemoved: 3, unknownModelCost: false,
  }])
  expect([...rows.sessionCostModels.values()]).toEqual([{
    sessionId: 's1', model: 'claude-opus-5-5', input: 10, output: 200, thinking: 50, cacheRead: 9000, cacheWrite: 700,
    cacheWrite5m: 0, cacheWrite1h: 700, webSearches: 1, costUsd: 1.5,
  }])
})

it('keeps the largest state of a session, whatever order the rows come in', () => {
  const rows = emptyCostStateRows()
  noteCostState(rows, costState('s1', 2, 20000, { totalLinesAdded: 40 }))
  noteCostState(rows, costState('s1', 1, 9000))
  noteCostState(rows, costState('s1', 2, 20016, { totalLinesAdded: 40 }))
  expect(rows.sessionCosts.get('s1')).toMatchObject({ costUsd: 2, durationMs: 20016, linesAdded: 40 })
  expect(rows.sessionCostModels.get('s1\u0000claude-opus-5-5')?.costUsd).toBe(2)
})

it('takes no other row, nor one without its session or totals', () => {
  const rows = emptyCostStateRows()
  noteCostState(rows, { type: 'api-request', sessionId: 's1' })
  noteCostState(rows, costState('', 1, 1))
  noteCostState(rows, costState('s2', Number.NaN, 1))
  noteCostState(rows, { type: 'cost-state', sessionId: 's3' })
  expect(rows.sessionCosts.size).toBe(0)
  expect(rows.sessionCostModels.size).toBe(0)
})

it('reads a row with missing counters and models as zeros and none', () => {
  const rows = emptyCostStateRows()
  noteCostState(rows, { type: 'cost-state', sessionId: 's1', totalCostUSD: 0.25, totalDuration: 500, modelUsage: { m: 'nope' } })
  expect(rows.sessionCosts.get('s1')).toEqual({
    sessionId: 's1', started: null, costUsd: 0.25, apiMs: 0, apiMsWithoutRetries: 0, toolMs: 0, durationMs: 500,
    linesAdded: 0, linesRemoved: 0, unknownModelCost: false,
  })
  expect(rows.sessionCostModels.size).toBe(0)
})
