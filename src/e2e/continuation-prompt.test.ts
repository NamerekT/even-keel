import { expect, it } from 'vitest'
import { PROMPTS } from '../chain/prompts.js'
import { commitAndMerge, ends } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

it('adds session instructions on launch and relay, but not to a chat reply after a service restart', { timeout: scaled(60_000) }, async () => {
  const run = new Harness()
  const instructions = 'Model-specific instructions.'
  run.config.profiles = [{ id: 'careful', name: 'Careful', prompt: instructions }]
  run.config.profile = 'careful'
  run.board.add('ABC-1')
  run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), ends({ say: 'Ready for the next step.' }), commitAndMerge())
  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const resumes = () => run.agent.calls.filter((call) => call.kind === 'resume')
  const unattended = PROMPTS.en.unattended({ main: 'main', pullRequests: false })
  try {
    await run.start()
    await run.post('chain/unattended', { on: true })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the question seen')
    expect(launches()[0]!.prompt).toContain(instructions)
    expect(launches()[0]!.prompt).toContain(unattended)

    await run.restart()
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the question restored')
    const session = run.agent.sessionsOf('ABC-1')[0]!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session.sessionId, ask: session.ask!.id, answers: {}, text: 'готово' })
    await run.until(() => resumes().length === 1 && run.agent.sessionsOf('ABC-1')[0]?.status === 'idle' && run.service.agentStatus('ABC-1') !== 'busy', 'the resumed turn finished')
    expect(resumes()[0]!.prompt).toContain('готово')
    expect(resumes()[0]!.prompt).not.toContain(instructions)
    expect(resumes()[0]!.prompt).not.toContain(unattended)

    await run.post('chain/restart', { project: PROJECT_ID, task: 'ABC-1' })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'the new session merged')
    expect(launches()).toHaveLength(2)
    expect(launches()[1]!.prompt).toContain(instructions)
    expect(launches()[1]!.prompt).toContain(unattended)
  } finally {
    await run.stop()
  }
})

it("ends a new session's prompt from \"New session with this message\" with the user's message, after the task's brief (BTN-1423)", { timeout: scaled(60_000) }, async () => {
  const run = new Harness()
  run.board.add('ABC-1')
  run.board.tasks.get('ABC-1')!.title = 'Carry the brief before the message'
  run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), commitAndMerge())
  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  try {
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the question seen')
    const session = run.agent.sessionsOf('ABC-1')[0]!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session.sessionId, ask: session.ask!.id, answers: {}, text: 'Use the new format.', renew: true })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'the new session merged')

    expect(launches()).toHaveLength(2)
    const prompt = launches()[1]!.prompt
    expect(prompt).toContain('Carry the brief before the message')
    expect(prompt.trimEnd().endsWith('Use the new format.')).toBe(true)
  } finally {
    await run.stop()
  }
})
