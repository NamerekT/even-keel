import { describe, expect, it } from 'vitest'
import type { SessionCheckpoint } from '../../../src/stats/checkpoint.js'
import { handoffAsk, ringFacts } from './contextRing.js'

const scale = { warn: 70, danger: 90 }

describe('ringFacts', () => {
  it('fills by the session’s own window and takes the scale’s thresholds', () => {
    expect(ringFacts(147_000, 285_000, scale, null)).toEqual({ tokens: 147_000, window: 285_000, percent: (147_000 / 285_000) * 100, level: 'ok', mark: null })
    expect(ringFacts(200_000, 250_000, scale, null).level).toBe('warn')
    expect(ringFacts(240_000, 250_000, scale, null).level).toBe('danger')
  })

  it('keeps only the tokens until the agent reports its window', () => {
    expect(ringFacts(100_000, null, scale, 70_000)).toEqual({ tokens: 100_000, window: null, percent: null, level: 'ok', mark: null })
  })

  it('leaves the fill unknown without any window', () => {
    expect(ringFacts(52_000, null, null, 180_000)).toEqual({ tokens: 52_000, window: null, percent: null, level: 'ok', mark: null })
  })

  it('caps the fill at the full window', () => {
    expect(ringFacts(300_000, 250_000, scale, null).percent).toBe(100)
  })

  it('puts the checkpoint threshold on the bar as a share of the window', () => {
    expect(ringFacts(90_000, 250_000, scale, 180_000).mark).toBe(72)
  })

  it('drops a threshold past the window', () => {
    expect(ringFacts(90_000, 250_000, scale, 260_000).mark).toBeNull()
  })
})

describe('handoffAsk', () => {
  const found: SessionCheckpoint = {
    project: 'p', task: 'ABC-1', handoffs: 0, first: 288_000, source: 'spent', late: null, hard: null, spent: 5_200_000, spentLimit: 8_000_000, spentFloor: 150_000,
    context: null, note: '.temp/handoff.md',
  }

  it('is the tokens the session has spent of its limit, and the context size it is asked at anyway', () => {
    expect(handoffAsk(found)).toEqual({ context: 288_000, spent: { now: 5_200_000, limit: 8_000_000 } })
  })

  it('is the context size alone under a pinned threshold', () => {
    expect(handoffAsk({ ...found, first: 180_000, source: 'config', spentLimit: null, spentFloor: null })).toEqual({ context: 180_000, spent: null })
  })

  it('is none when the project turned handoffs off or the chain did not start the session', () => {
    expect(handoffAsk({ ...found, source: 'off' })).toBeNull()
    expect(handoffAsk(null)).toBeNull()
  })
})
