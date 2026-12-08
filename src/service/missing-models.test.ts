import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { RunChoice } from '../sessions/launch.js'
import type { TaskRun } from '../sessions/runs.js'
import { missingModelOf, missingModels, type MissingModelContext } from './missing-models.js'

const COPILOT = ['claude-sonnet-5.5', 'claude-opus-5.5']
const run = (provider: string, model: string): TaskRun => ({ provider, model, effort: null })

function context(runs: Record<string, Record<string, TaskRun>>, lists: Record<string, string[]>): MissingModelContext {
  return {
    choiceFor: (project, task): RunChoice => {
      const own = runs[project!]![task!]!
      // A provider the pool has no account for runs on the project's own.
      return own.provider === 'opencode' ? { provider: 'claude', account: 'claude', model: null, effort: null, fallback: 'opencode' } : { provider: own.provider!, account: own.provider!, model: own.model, effort: null, fallback: null }
    },
    homes: { find: (key) => (key in lists ? ({ key, agent: key, dir: `/accounts/${key}` } as AccountHome) : undefined) },
    models: { missing: (home, model) => (lists[home.key]!.includes(model) ? null : lists[home.key]!) },
  }
}

describe('missing run models (BTN-2042)', () => {
  it("names the nearest models when the project's account of the provider lacks the run's model", () => {
    const ctx = context({ P: { 'P-1': run('copilot', 'claude-sonnet-5-5'), 'P-2': run('copilot', 'claude-opus-5.5') } }, { copilot: COPILOT })
    expect(missingModelOf(ctx, 'P', 'P-1', run('copilot', 'claude-sonnet-5-5'))).toEqual(COPILOT)
    expect(missingModelOf(ctx, 'P', 'P-2', run('copilot', 'claude-opus-5.5'))).toBeNull()
  })

  it('tells nothing of a run that falls back to another provider or whose account is not here', () => {
    const ctx = context({ P: { 'P-1': run('opencode', 'big-pickle'), 'P-2': run('codex', 'gpt-x') } }, { claude: ['opus'] })
    expect(missingModelOf(ctx, 'P', 'P-1', run('opencode', 'big-pickle'))).toBeNull()
    expect(missingModelOf(ctx, 'P', 'P-2', run('codex', 'gpt-x'))).toBeNull()
  })

  it('gathers the missing models of every run by provider, each once', () => {
    const runs = {
      P: { 'P-1': run('copilot', 'claude-sonnet-5-5'), 'P-2': run('copilot', 'claude-opus-5.5') },
      Q: { 'Q-1': run('copilot', 'claude-sonnet-5-5'), 'Q-2': { provider: 'copilot', model: null, effort: 'high' } },
    }
    expect(missingModels(context(runs, { copilot: COPILOT }), runs)).toEqual({ copilot: ['claude-sonnet-5-5'] })
    expect(missingModels(context({}, {}), {})).toEqual({})
  })
})
