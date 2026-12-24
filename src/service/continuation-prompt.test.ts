import { describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { PROMPTS } from '../chain/prompts.js'
import { resumePrompt, type HandoffSession } from '../chain/relay.js'
import { NO_PROFILE } from '../sessions/profiles.js'
import { asksThroughTasks } from '../taskmcp/asks.js'
import { wirePlanFor } from './accounts.js'
import { goOnWith, resumeWith, steer } from './chain.js'

type Planning = Parameters<typeof wirePlanFor>[0]

const instructions = 'Model-specific instructions.'

function setup() {
  const home = { key: 'test', agent: 'claude' } as AccountHome
  const planning = {
    unattended: () => true,
    promptLanguage: () => 'en', projectOf: () => undefined,
    knownTask: () => undefined, hasAccount: () => true, demo: { owns: () => false }, runOfTask: () => undefined,
    configStore: { current: {
      provider: 'claude', accounts: { claude: 'test' }, settings: {}, profile: 'p1',
      profiles: [{ id: 'p1', name: 'Sonnet', ...NO_PROFILE, provider: 'claude', model: 'sonnet', prompt: instructions }],
    } },
  } as unknown as Parameters<typeof wirePlanFor>[0]
  const reply = vi.fn().mockResolvedValue('session-1')
  const resumeIn = vi.fn().mockResolvedValue('session-1')
  const ctx = {
    planFor: wirePlanFor(planning), projectOf: planning.projectOf,
    agentExtras: () => ({ protection: false }), settingsFor: () => ({ test: true }),
    monitor: { holds: { during: (_id: string, action: () => Promise<string>) => action(), starts: () => {} } },
    approved: () => false, homeOf: () => home, liveView: () => undefined,
    agentOf: () => ({ reply }), daemons: { prepare: vi.fn() }, stopIn: vi.fn(), resumeIn,
  } as unknown as Parameters<typeof goOnWith>[0]
  ctx.goOnWith = (account, task, session, prompt) => goOnWith(ctx, account, task, session, prompt)
  const session = { sessionId: 'session-1', account: 'test', cwd: '/test/worktree', stopped: true } as HandoffSession
  return { ctx, home, session, reply, resumeIn, planning }
}

describe('continuation prompts', () => {
  it('keeps the initial launch plan enriched', () => {
    const { ctx } = setup()
    const plan = ctx.planFor('ABC-1', 'Start')
    expect(plan.prompt).toContain(instructions)
    expect(plan.prompt).toContain(PROMPTS.en.unattended({ main: 'main', pullRequests: false }))
    expect(plan.model).toBe('sonnet')
  })

  it("gives the unattended rules the project's main branch and its PR mode (BTN-2406)", () => {
    const { ctx, planning } = setup()
    planning.configStore.current.settings = { 'project-1': { branch: 'dev', pullRequests: true } } as typeof planning.configStore.current.settings
    expect(ctx.planFor('ABC-1', 'Start', 'project-1').prompt).toContain(PROMPTS.en.unattended({ main: 'dev', pullRequests: true }))
  })

  it('gives a project without git the unattended rules without git', () => {
    const { ctx, planning } = setup()
    planning.configStore.current.settings = { 'project-1': { git: false } } as typeof planning.configStore.current.settings
    const plan = ctx.planFor('ABC-1', 'Start', 'project-1')
    expect(plan.prompt).toContain(PROMPTS.en.plain.unattended)
    expect(plan.prompt).not.toContain('Do not merge the branch')
  })

  describe('the line about ask_user (BTN-2179)', () => {
    const withTasks = { unattended: () => false, asks: (_project: string, agent: string) => asksThroughTasks(agent) }
    const on = (agent: string, over: Partial<Planning> = withTasks, project: string | undefined = 'project-1') => {
      const { planning } = setup()
      Object.assign(planning.configStore.current, { provider: agent, accounts: { [agent]: 'test' } })
      planning.configStore.current.profiles[0]!.provider = agent
      const plan = wirePlanFor({ ...planning, ...over })('ABC-1', 'Start', project)
      expect(plan.provider).toBe(agent)
      return plan.prompt
    }

    it.each(['codex', 'copilot', 'opencode'])('is in the first prompt of a %s session, before the profile\'s text', (agent) => {
      const prompt = on(agent)
      expect(prompt).toContain(PROMPTS.en.askUser)
      expect(prompt.indexOf(PROMPTS.en.askUser)).toBeLessThan(prompt.indexOf(instructions))
    })

    it('is not there for Claude, which has its own tool', () => {
      expect(on('claude')).not.toContain('ask_user')
    })

    it('is not there without the tasks server, in unattended mode and with no project', () => {
      expect(on('codex', { ...withTasks, asks: () => false })).not.toContain('ask_user')
      expect(on('codex', { ...withTasks, unattended: () => true })).not.toContain(PROMPTS.en.askUser)
      const { planning } = setup()
      expect(wirePlanFor({ ...planning, ...withTasks })('ABC-1', 'Start').prompt).not.toContain('ask_user')
    })
  })

  it.each(['готово', '  Keep the spacing.\n\n', resumePrompt('en')])('resumes with the exact continuation %j', async (prompt) => {
    const { ctx, home, session, resumeIn } = setup()
    await resumeWith(ctx, 'ABC-1', session, prompt)
    expect(resumeIn).toHaveBeenCalledExactlyOnceWith(home, session, expect.objectContaining({
      prompt, model: 'sonnet', cwd: session.cwd, settings: { test: true }, protection: false,
    }))
  })

  it('steers a running SDK session with the exact message', async () => {
    const { ctx, home, session, reply } = setup()
    delete session.stopped
    expect(await steer(ctx, 'ABC-1', session, 'готово')).toBe(true)
    expect(reply).toHaveBeenCalledExactlyOnceWith(home, session, expect.objectContaining({ prompt: 'готово', model: 'sonnet' }))
  })

  it('uses a changed model without adding its prompt to the continuation', async () => {
    const { ctx, home, session, planning } = setup()
    planning.configStore.current.profiles[0]!.model = 'haiku'
    expect(await goOnWith(ctx, home, 'ABC-1', session, 'Continue')).toMatchObject({ prompt: 'Continue', model: 'haiku' })
  })
})
