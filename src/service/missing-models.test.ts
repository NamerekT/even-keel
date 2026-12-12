import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { plainRun, runChoice, runProfile } from '../sessions/launch.js'
import { NO_PROFILE, type RunProfile } from '../sessions/profiles.js'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import { missingModelOf, missingModels, type MissingModelContext } from './missing-models.js'

const COPILOT = ['claude-sonnet-5.5', 'claude-opus-5.5']
const SONNET: RunProfile = { ...NO_PROFILE, id: 'sonnet', name: 'Sonnet', provider: 'copilot', model: 'claude-sonnet-5-5' }
const run = (provider: string, model: string | null): TaskRun => taskRun({ provider, model })

/** Every task runs on the account of its model's agent, OpenCode's on the project's Claude account. */
function context(runs: Record<string, Record<string, TaskRun>>, lists: Record<string, string[]>): MissingModelContext {
  return {
    choiceFor: (project, task) => {
      const own = runs[project!]![task!]!
      const { provider } = runProfile(own, [SONNET])!
      const account = provider === 'opencode' ? 'claude' : provider!
      return runChoice({ ...own, account: { provider: account, key: account } }, { ...plainRun('claude', 'claude'), profiles: [SONNET] }, () => true)
    },
    configStore: { current: { profiles: [SONNET] } },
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

  it('reads the model of a named profile (BTN-2104)', () => {
    const named = taskRun({ profile: 'sonnet' })
    const ctx = context({ P: { 'P-1': named } }, { copilot: COPILOT })
    expect(missingModelOf(ctx, 'P', 'P-1', named)).toEqual(COPILOT)
    expect(missingModels(ctx, { P: { 'P-1': named } })).toEqual({ copilot: ['claude-sonnet-5-5'] })
  })

  it('tells nothing of a run whose account is of another agent or is not here', () => {
    const ctx = context({ P: { 'P-1': run('opencode', 'big-pickle'), 'P-2': run('codex', 'gpt-x') } }, { claude: ['opus'] })
    expect(missingModelOf(ctx, 'P', 'P-1', run('opencode', 'big-pickle'))).toBeNull()
    expect(missingModelOf(ctx, 'P', 'P-2', run('codex', 'gpt-x'))).toBeNull()
  })

  it('gathers the missing models of every run by provider, each once', () => {
    const runs = {
      P: { 'P-1': run('copilot', 'claude-sonnet-5-5'), 'P-2': run('copilot', 'claude-opus-5.5') },
      Q: { 'Q-1': run('copilot', 'claude-sonnet-5-5'), 'Q-2': taskRun({ provider: 'copilot', effort: 'high' }) },
    }
    expect(missingModels(context(runs, { copilot: COPILOT }), runs)).toEqual({ copilot: ['claude-sonnet-5-5'] })
    expect(missingModels(context({}, {}), {})).toEqual({})
  })
})
