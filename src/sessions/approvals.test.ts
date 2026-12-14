import { describe, expect, it } from 'vitest'
import { Approvals } from './approvals.js'
import { replyPrompt, type Ask } from './ask.js'
import { NO_APPROVAL } from './permission.js'

const SESSION = 'session-1'
const PUBLISH = { command: 'npm publish', description: 'Publish the package' }

function approvals(unattended = false) {
  let now = 0
  const registry = new Approvals({ language: () => 'en', unattended: () => unattended, now: () => now })
  return { registry, wait: (ms: number) => (now += ms) }
}

const reply = (ask: Ask, answer: string | undefined, text = '') =>
  replyPrompt({ from: 'page', answers: answer === undefined ? {} : { [ask.questions[0]!.question]: answer }, text, files: [] }, ask, 'en')

describe('Approvals', () => {
  it('puts a call the hook asks about to the user as a question until it is answered', () => {
    const { registry } = approvals()
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toBeNull()
    const ask = registry.ask(SESSION)!
    expect(ask.id).toMatch(/^perm:session-1:[0-9a-f]+:0$/)
    expect(ask.questions[0]).toMatchObject({ question: 'Allow the session to run Bash?' })
    expect(ask.questions[0]!.options[0]).toMatchObject({ label: 'Allow', preview: expect.stringMatching(/^npm publish(\n|$)/) })
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toBeNull()
    expect(registry.ask(SESSION)?.id).toBe(ask.id)
    expect(registry.ask('session-2')).toBeNull()
  })

  it('leaves the dialog of AskUserQuestion to the question it asks, attended or not', () => {
    const input = { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] }
    for (const unattended of [false, true]) {
      const { registry } = approvals(unattended)
      expect(registry.poll(SESSION, 'AskUserQuestion', input, 0)).toBeUndefined()
      expect(registry.ask(SESSION)).toBeNull()
    }
  })

  it('hands the decision to the next poll of the same call, once', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    const ask = registry.ask(SESSION)!
    expect(registry.answer(SESSION, reply(ask, 'Allow'))).toEqual({ kind: 'allow', message: null })
    expect(registry.ask(SESSION)).toBeNull()
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toEqual({ behavior: 'allow' })
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toBeNull()
  })

  // The page hides a question it has answered by its id (BTN-2136).
  it('asks about the same call made again as a new question, and about one hook always as the same', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    const first = registry.ask(SESSION)!
    registry.answer(SESSION, reply(first, 'Allow'))
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 60_000)).toBeNull()
    const second = registry.ask(SESSION)!
    expect(second.id).not.toBe(first.id)
    expect(second.questions).toEqual(first.questions)
    const restarted = approvals().registry
    restarted.poll(SESSION, 'Bash', PUBLISH, 60_000)
    expect(restarted.ask(SESSION)!.id).toBe(second.id)
  })

  it('asks about two equal calls waiting together one by one, each decision going to its own hook', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 1)
    registry.poll(SESSION, 'Bash', PUBLISH, 2)
    const first = registry.ask(SESSION)!
    registry.answer(SESSION, reply(first, 'Allow'))
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 2)).toBeNull()
    expect(registry.ask(SESSION)!.id).not.toBe(first.id)
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 1)).toEqual({ behavior: 'allow' })
  })

  it('refuses the call on "Deny" or on words of the user own', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.answer(SESSION, reply(registry.ask(SESSION)!, 'Deny'))
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toEqual({ behavior: 'deny', message: 'The user denied this call: do without it.' })
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toBeNull()
    const words = reply(registry.ask(SESSION)!, undefined, 'Publish from CI instead')
    registry.answer(SESSION, words)
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toEqual({ behavior: 'deny', message: words.trim() })
  })

  it('answers the oldest of calls waiting together, then shows the next', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.poll(SESSION, 'Edit', { file_path: 'a.ts' }, 0)
    registry.answer(SESSION, reply(registry.ask(SESSION)!, 'Allow'))
    expect(registry.ask(SESSION)?.questions[0]?.question).toBe('Allow the session to run Edit?')
    expect(registry.poll(SESSION, 'Edit', { file_path: 'a.ts' }, 0)).toBeNull()
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toEqual({ behavior: 'allow' })
  })

  it('has no approval to answer when none waits', () => {
    const { registry } = approvals()
    expect(registry.answer(SESSION, 'go on')).toBeNull()
  })

  it('forgets a call its hook stopped asking about: the dialog was answered elsewhere or the hook ran out', () => {
    const { registry, wait } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    wait(9_000)
    expect(registry.ask(SESSION)).not.toBeNull()
    wait(2_000)
    expect(registry.ask(SESSION)).toBeNull()
    expect(registry.answer(SESSION, 'Allow')).toBeNull()
  })

  it('closes the calls of a session that no longer waits: their dialog was answered elsewhere, and their hooks go', () => {
    const { registry, wait } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.settle(new Set())
    expect(registry.ask(SESSION)).not.toBeNull()
    wait(5_000)
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    wait(5_000)
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.settle(new Set([SESSION]))
    expect(registry.ask(SESSION)).not.toBeNull()
    registry.settle(new Set())
    expect(registry.ask(SESSION)).toBeNull()
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toBeUndefined()
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 10_001)).toBeNull()
  })

  it('tells of a new call once, and shows it before the session is seen waiting (BTN-2132)', () => {
    const told: string[] = []
    const registry = new Approvals({ language: () => 'en', unattended: () => false, now: () => 0, onCall: (sessionId) => told.push(sessionId) })
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    expect(told).toEqual([SESSION])
    expect(registry.ask(SESSION, false)?.id).toBe(registry.ask(SESSION)!.id)
  })

  it('shows a call of a session not waiting no longer than the status may lag', () => {
    const { registry, wait } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.settle(new Set())
    expect(registry.ask(SESSION, false)).not.toBeNull()
    wait(9_000)
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    wait(1_000)
    expect(registry.ask(SESSION, false)).toBeNull()
  })

  it('hides a call at once when its session, seen waiting on it, waits no longer: it was answered elsewhere', () => {
    const { registry } = approvals()
    registry.poll(SESSION, 'Bash', PUBLISH, 0)
    registry.settle(new Set([SESSION]))
    registry.settle(new Set())
    expect(registry.ask(SESSION, false)).toBeNull()
    // The answer would go to the oldest call, so a later one is not shown ahead of it.
    registry.poll(SESSION, 'Edit', { file_path: 'a.ts' }, 1)
    expect(registry.ask(SESSION, false)).toBeNull()
  })

  it('refuses at once while the chain runs unattended', () => {
    const { registry } = approvals(true)
    expect(registry.poll(SESSION, 'Bash', PUBLISH, 0)).toEqual({ behavior: 'deny', message: NO_APPROVAL })
    expect(registry.ask(SESSION)).toBeNull()
  })
})
