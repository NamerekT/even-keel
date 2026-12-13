import { describe, expect, it } from 'vitest'
import { linkKey } from '../../src/agent/model-links.js'
import { NO_PROFILE, type RunProfile } from '../../src/sessions/profiles.js'
import { taskRun, type TaskRun } from '../../src/sessions/runs.js'
import { fakeEntry } from './live/fakeAccounts.js'
import { fakeConfig } from './live/fakeConfig.js'
import { taskRunLook, type RunLookState, type TaskRan } from './taskRun.js'

const HAIKU: RunProfile = { id: 'haiku', name: 'Claude | haiku', ...NO_PROFILE, provider: 'claude', model: 'haiku' }
const COPILOT = { provider: 'copilot', key: 'gh' }

/** `on` — the account the project runs on; the Copilot one has Haiku, the Codex one does not. */
function look(run: TaskRun, on: { provider: string; key: string }, ran: TaskRan = {}, patch: Partial<RunLookState> = {}) {
  const config = fakeConfig()
  const accounts = [fakeEntry({ key: 'global' }), fakeEntry({ key: 'gh', agent: 'copilot' }), fakeEntry({ key: 'codex', agent: 'codex' })]
  config.profiles = [HAIKU]
  config.projects = { ABC: { ...config.projects.ABC!, provider: on.provider, accounts: { [on.provider]: on.key }, profile: null } }
  return taskRunLook(
    { runs: { ABC: { 'ABC-1': run } }, config, account: { active: 'global', accounts, login: null, loginBlock: null, apps: [], pool: [], missing: [] }, modelNames: { [linkKey({ provider: 'claude', model: 'haiku' })]: { gh: 'claude-haiku-5.5' } }, ...patch },
    'ABC',
    'ABC-1',
    ran,
  )
}

describe('taskRunLook', () => {
  const profile = taskRun({ profile: 'haiku' })
  const claude = { provider: 'claude', key: 'global' }

  it("names the agent of the run's own account, the profile's model as it is", () => {
    expect(look(taskRun({ profile: 'haiku', account: COPILOT }), claude)).toMatchObject({ agent: 'copilot', provider: 'claude', model: 'haiku', profile: 'Claude | haiku' })
  })

  it("names the agent of the project's account when the run has none", () => {
    expect(look(profile, COPILOT)).toMatchObject({ agent: 'copilot', model: 'haiku' })
    expect(look(profile, claude)).not.toHaveProperty('agent')
  })

  it("keeps the profile's agent where the account has no such model: nothing starts there", () => {
    expect(look(profile, { provider: 'codex', key: 'codex' })).not.toHaveProperty('agent')
  })

  it('goes by the agent the task ran on rather than by the settings since', () => {
    expect(look(profile, claude, { agent: 'copilot' })).toMatchObject({ agent: 'copilot' })
    expect(look(profile, COPILOT, { agent: 'claude' })).not.toHaveProperty('agent')
  })

  it('goes back to the settings when the run was changed to a model that agent does not have', () => {
    expect(look(profile, COPILOT, { agent: 'codex' })).toMatchObject({ agent: 'copilot' })
  })

  it("takes the launch levels of the task's machine", () => {
    const runLevels = { nas: { projects: { ABC: { profile: null, account: COPILOT } } } }
    expect(look(profile, claude, { machine: 'nas' }, { runLevels })).toMatchObject({ agent: 'copilot' })
    expect(look(profile, claude, {}, { runLevels })).not.toHaveProperty('agent')
  })

  it('shows nothing for a task that runs as its project says', () => {
    expect(look(taskRun({}), COPILOT)).toBeNull()
  })
})
