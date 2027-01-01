import { describe, expect, it } from 'vitest'
import {
  checkpointThreshold, CLAUDE_COMPACTION_GAP, CONTEXT_CEILING, DEFAULT_FIRST, DEFAULT_SHARES, sessionThreshold, SPENT_FLOOR, SPENT_LIMIT, spentOf, withinWindow,
} from './checkpoint.js'

describe('withinWindow', () => {
  it('lowers a threshold not pinned to the share of the session window, marking it so', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 258_400)).toMatchObject({ first: 186_000, source: 'window' })
    expect(withinWindow({ first: 220_000, source: 'spent' }, 250_000)).toMatchObject({ first: 180_000, source: 'window' })
  })

  it('gives the late and hard thresholds as shares of the window, rounded down to 1k', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 258_400)).toEqual({ first: 186_000, source: 'window', late: 219_000, hard: 245_000 })
    expect(withinWindow({ first: 160_000, source: 'spent' }, 250_000)).toEqual({ first: 160_000, source: 'spent', late: 212_000, hard: 237_000 })
  })

  it('leaves a threshold under the share, one without a window, and one pinned in the settings alone', () => {
    expect(withinWindow({ first: 160_000, source: 'spent' }, 258_400)).toMatchObject({ first: 160_000, source: 'spent' })
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, null)).toEqual({ first: DEFAULT_FIRST, source: 'default', late: null, hard: null })
    expect(withinWindow({ first: 999_999, source: 'config' }, 250_000)).toEqual({ first: 999_999, source: 'config', late: null, hard: null })
  })

  it('takes the shares from the settings when given', () => {
    const shares = { first: 60, late: 90, hard: 100 }
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 250_000, shares)).toEqual({ first: 150_000, source: 'window', late: 225_000, hard: 250_000 })
    expect(withinWindow({ first: 140_000, source: 'spent' }, 250_000, shares)).toEqual({ first: 140_000, source: 'spent', late: 225_000, hard: 250_000 })
    expect(withinWindow({ first: 999_999, source: 'config' }, 250_000, shares)).toEqual({ first: 999_999, source: 'config', late: null, hard: null })
  })

  it('keeps the late and hard thresholds of a Claude session before its compaction, about 32k short of the window', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 250_000, DEFAULT_SHARES, 'claude')).toEqual({ first: 173_000, source: 'window', late: 173_000, hard: 173_000 })
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 258_400, DEFAULT_SHARES, 'claude')).toMatchObject({ late: 181_000, hard: 181_000 })
  })

  it('leaves a small window its work: the margin is at most a quarter of the compaction point (EKR-206)', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 200_000, DEFAULT_SHARES, 'claude')).toEqual({ first: 126_000, source: 'window', late: 126_000, hard: 126_000 })
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 150_000, DEFAULT_SHARES, 'claude')).toMatchObject({ first: 88_000, late: 88_000, hard: 88_000 })
  })

  it.each([100_000, 150_000, 200_000, 250_000, 400_000, 1_000_000])('keeps first ≤ late ≤ hard on a window of %i', (window) => {
    const { first, late, hard } = withinWindow({ first: 999_999, source: 'spent' }, window, DEFAULT_SHARES, 'claude')
    expect(first).toBeLessThanOrEqual(late!)
    expect(late).toBeLessThanOrEqual(hard!)
    expect(hard).toBeLessThan(window - CLAUDE_COMPACTION_GAP)
  })

  it('keeps the thresholds of a Codex session before the compaction point Even Keel set, and before its own without one', () => {
    const claude = withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 250_000, DEFAULT_SHARES, 'claude')
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 250_000, DEFAULT_SHARES, 'codex', 218_000)).toEqual(claude)
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 237_500, DEFAULT_SHARES, 'codex', 218_000)).toMatchObject({ late: 173_000, hard: 173_000 })
    // 258400 is 95% of the model's 272000; Codex compacts at 90% of that, 244800.
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 258_400, DEFAULT_SHARES, 'codex')).toEqual({ first: 186_000, source: 'window', late: 199_000, hard: 199_000 })
  })

  it('takes the Codex own point when the one set comes after it', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 258_400, DEFAULT_SHARES, 'codex', 368_000)).toMatchObject({ late: 199_000, hard: 199_000 })
  })

  it("keeps an OpenCode session without a window before the point of its model's limits", () => {
    const at = (point: number) => withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 200_000, DEFAULT_SHARES, 'opencode', point)
    // 168000 on 1.x and 170000 on 2.x for a model of 200000 with 32000 out; a quarter of the point is its margin.
    expect(at(168_000)).toEqual({ first: 126_000, source: 'window', late: 126_000, hard: 126_000 })
    expect(at(170_000)).toEqual({ first: 127_000, source: 'window', late: 127_000, hard: 127_000 })
    // The same model with an input limit of 160000.
    expect(at(136_000)).toEqual({ first: 102_000, source: 'window', late: 102_000, hard: 102_000 })
  })

  it('takes the share when it comes before the compaction', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 400_000, DEFAULT_SHARES, 'claude')).toMatchObject({ late: 323_000, hard: 323_000 })
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 400_000, { first: 50, late: 60, hard: 70 }, 'claude')).toMatchObject({ late: 240_000, hard: 280_000 })
  })

  it('keeps the first threshold of a Claude session before its compaction, and only the share for another agent', () => {
    const shares = { first: 90, late: 92, hard: 95 }
    expect(withinWindow({ first: 250_000, source: 'spent' }, 250_000, shares, 'claude')).toMatchObject({ first: 173_000, source: 'window' })
    expect(withinWindow({ first: 300_000, source: 'spent' }, 400_000, DEFAULT_SHARES, 'claude')).toMatchObject({ first: 288_000, source: 'window' })
    expect(withinWindow({ first: 250_000, source: 'spent' }, 250_000, shares, 'opencode')).toMatchObject({ first: 225_000, source: 'window' })
  })

  it('leaves the shares alone for an agent whose compaction is not measured, and a pinned threshold alone for Claude', () => {
    expect(withinWindow({ first: DEFAULT_FIRST, source: 'default' }, 250_000, DEFAULT_SHARES, 'opencode')).toMatchObject({ late: 212_000, hard: 237_000 })
    expect(withinWindow({ first: 999_999, source: 'config' }, 250_000, DEFAULT_SHARES, 'claude')).toEqual({ first: 999_999, source: 'config', late: null, hard: null })
  })
})

describe('sessionThreshold', () => {
  const session = { pinned: null, spent: 1_000_000, window: 400_000, shares: DEFAULT_SHARES, agent: 'claude', compactAt: null }

  it('asks by the tokens spent, with the window as the ceiling of the context', () => {
    expect(sessionThreshold(session)).toEqual({ first: 288_000, source: 'spent', late: 323_000, hard: 323_000, spent: 1_000_000, spentLimit: SPENT_LIMIT, spentFloor: SPENT_FLOOR })
  })

  it.each([
    [200_000, 126_000],
    [250_000, 173_000],
    [1_000_000, 720_000],
    [null, CONTEXT_CEILING],
  ])('takes the ceiling from a window of %s, not from a number of its own', (window, first) => {
    expect(sessionThreshold({ ...session, window })).toMatchObject({ first, source: 'spent', spentLimit: SPENT_LIMIT })
  })

  it('keeps the ceiling before the compaction point Even Keel set', () => {
    expect(sessionThreshold({ ...session, agent: 'codex', window: 400_000, compactAt: 218_000 })).toMatchObject({ first: 173_000, late: 173_000, hard: 173_000 })
  })

  it('asks nothing by the tokens of a session that has not changed a file yet, its ceiling as ever (BTN-2551)', () => {
    const found = sessionThreshold({ ...session, spent: 30_000_000, edited: false })
    expect(found).toEqual({ first: 288_000, source: 'spent', late: 323_000, hard: 323_000, spent: 30_000_000, spentLimit: null, spentFloor: null })
  })

  it.each([true, null, undefined])('asks by the tokens spent with %s told of its edits', (edited) => {
    expect(sessionThreshold({ ...session, edited })).toMatchObject({ spentLimit: SPENT_LIMIT, spentFloor: SPENT_FLOOR })
  })

  it('leaves a pinned threshold and unknown tokens to a session without edits', () => {
    expect(sessionThreshold({ ...session, pinned: 250_000, edited: false })).toMatchObject({ first: 250_000, source: 'config' })
    expect(sessionThreshold({ ...session, spent: null, edited: false })).toMatchObject({ first: DEFAULT_FIRST, source: 'default' })
  })

  it('gives way to a pinned threshold, past the window too', () => {
    for (const pinned of [120_000, 999_999]) {
      expect(sessionThreshold({ ...session, pinned, spent: 50_000_000 })).toMatchObject({ first: pinned, source: 'config', late: null, hard: null, spentLimit: null, spentFloor: null })
    }
  })

  it('goes by the default context size while the tokens are not known', () => {
    expect(sessionThreshold({ ...session, spent: null })).toMatchObject({ first: DEFAULT_FIRST, source: 'default', late: 323_000, spent: null, spentLimit: null })
    expect(sessionThreshold({ ...session, spent: null, window: 250_000 })).toMatchObject({ first: 173_000, source: 'window', spentLimit: null })
  })
})

describe('spentOf', () => {
  it('is all the model read, without what it wrote', () => {
    expect(spentOf({ input: 1_000, output: 50_000, cacheRead: 7_000_000, cacheWrite: 200_000 })).toBe(7_201_000)
  })
})

describe('checkpointThreshold', () => {
  it('is the tokens of a session, or the context size the settings pin', () => {
    expect(checkpointThreshold('ABC', null)).toEqual({ project: 'ABC', source: 'spent', tokens: SPENT_LIMIT })
    expect(checkpointThreshold('ABC', 180_000)).toEqual({ project: 'ABC', source: 'config', tokens: 180_000 })
  })
})
