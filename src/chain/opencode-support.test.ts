import { describe, expect, it } from 'vitest'
import { ModelCatalog } from '../agent/models.js'
import { copilotFreeRefused } from '../opencode/support.js'
import { plainRun, runChoice } from '../sessions/launch.js'
import { taskRun } from '../sessions/runs.js'
import { setup, task } from './dispatcher.fixture.js'

describe('OpenCode on Copilot in a chain (BTN-574)', () => {
  it('pauses before launching on a Copilot Free folder', async () => {
    const { dispatcher, launched } = setup({ blocked: copilotFreeRefused() })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: copilotFreeRefused() })
  })

  it("launches a Copilot model from the task's run the account lists", async () => {
    const labelled = task('ABC-1')
    const run = taskRun({ provider: 'opencode', model: 'github-copilot/claude-sonnet-5.5', account: { provider: 'opencode', key: 'paid' } })
    const choice = runChoice(run, plainRun('claude', 'global'), () => true)
    const listed = { models: ['github-copilot/claude-sonnet-5.5', 'github-copilot/gpt-6.1'] }
    const models = new ModelCatalog({ list: async () => listed as never, title: () => 'OpenCode', name: () => 'Paid', now: Date.now, log: () => {} })
    expect(await models.refusal({ key: choice.account, agent: choice.provider, dir: '/unused', global: false }, labelled.id, choice.model)).toBeUndefined()
    const { dispatcher, launched } = setup({})
    dispatcher.setTasks('ABC', [labelled])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toHaveLength(1)
  })
})
