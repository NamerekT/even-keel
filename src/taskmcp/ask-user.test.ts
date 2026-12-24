import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES } from '../chain/rules.js'
import { unattendedSteps } from '../chain/relay.js'
import type { Tracker } from '../tracker/source.js'
import { AWAY_ASK, QUESTION_ASKED } from './ask-user.js'
import type { TasksDeps, TasksScope } from './calls.js'
import { MachineTasks, tasksPathOf, type MachineTasksDeps } from './machine.js'
import { TasksMcp } from './server.js'

const CHAIN: TasksScope = { project: 'p1', task: 'ABC-1', asks: true }
const CHAT: TasksScope = { project: 'p1', task: null, asks: true }

const STEPS = unattendedSteps('en', { main: 'dev', pullRequests: false })
const stepsOf = (project: string | null, task: string | null) => (project === CHAIN.project && task === CHAIN.task ? STEPS : `no steps for ${project} ${task}`)

const server = (unattended = false) =>
  new TasksMcp({ db: undefined as never, readers: () => [], run: async () => undefined as never, modelOf: () => null, unattended: (...of: Parameters<typeof stepsOf>) => (unattended ? { steps: stepsOf(...of), language: 'en' } : null) } as unknown as TasksDeps, '1')

const option = (label: string) => ({ label, description: `About ${label}` })
const question = (extra: Record<string, unknown> = {}) => ({ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [option('Red'), option('Blue')], ...extra })
const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user', arguments: args } })

async function ask(args: Record<string, unknown>, scope = CHAIN, unattended = false): Promise<{ text: string; refused: boolean }> {
  const reply = (await server(unattended).handle(call(args), scope))!.result as { content: { text: string }[]; isError?: boolean }
  return { text: reply.content[0]!.text, refused: reply.isError === true }
}

describe('ask_user (BTN-2138)', () => {
  it('takes one to four questions and tells the session to end its turn', async () => {
    expect(await ask({ questions: [question()] })).toEqual({ text: QUESTION_ASKED, refused: false })
    const four = ['A?', 'B?', 'C?', 'D?'].map((text) => question({ question: text, multiSelect: true }))
    expect(await ask({ questions: four })).toEqual({ text: QUESTION_ASKED, refused: false })
    expect(QUESTION_ASKED).toMatch(/end your turn/i)
  })

  it('refuses what the card cannot show, naming the question', async () => {
    const refusals: [Record<string, unknown>, RegExp][] = [
      [{}, /"questions" must be a list of 1 to 4/],
      [{ questions: [] }, /"questions" must be a list of 1 to 4/],
      [{ questions: ['A?', 'B?', 'C?', 'D?', 'E?'].map((text) => question({ question: text })) }, /1 to 4/],
      [{ questions: [question({ question: ' ' })] }, /questions #1: "question" is required/],
      [{ questions: [question(), question({ question: 'Size?', options: [option('S')] })] }, /questions #2: "options" must be a list of 2 to 4/],
      [{ questions: [question({ options: [option('Red'), { description: 'no label' }] })] }, /questions #1: option #2 has no "label"/],
      [{ questions: [question({ options: [option('Red'), option('Red')] })] }, /questions #1: two options are labelled "Red"/],
      [{ questions: [question(), question()] }, /two questions have the same text/],
      [{ questions: [question({ kind: 'x' })] }, /questions #1: "kind" is not a field of a question/],
    ]
    for (const [args, reason] of refusals) {
      const answer = await ask(args)
      expect(answer.refused, String(reason)).toBe(true)
      expect(answer.text).toMatch(reason)
    }
  })

  it('refuses a chain session while nobody is there; a chat has its person', async () => {
    const refused = await ask({ questions: [question()] }, CHAIN, true)
    expect(refused.refused).toBe(true)
    expect(refused.text).toMatch(/unattended/i)
    expect(refused.text).toMatch(/your turn is not over/i)
    expect(await ask({ questions: [question()] }, CHAT, true)).toEqual({ text: QUESTION_ASKED, refused: false })
  })

  it('carries the steps that park the task, since the prompt of a session started before the mode has none (BTN-2403)', async () => {
    const { text } = await ask({ questions: [question()] }, CHAIN, true)
    expect(text).toContain(STEPS)
    expect(text).toMatch(/Comment on the task:.*the question with its options[^]*question label[^]*move the task to Backlog/)
    expect(text).not.toMatch(/prompt|line above/i)
  })

  it('is shown only on an address of an agent without its own question tool', async () => {
    const names = async (scope: TasksScope) => ((await server().handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, scope))!.result as { tools: { name: string }[] }).tools.map((tool) => tool.name)
    expect(await names(CHAIN)).toContain('ask_user')
    expect(await names(CHAT)).toContain('ask_user')
    expect(await names({ project: 'p1', task: 'ABC-1' })).not.toContain('ask_user')
    expect(await names({ project: null, task: null })).not.toContain('ask_user')
    const other = (await server().handle(call({ questions: [question()] }), { project: 'p1', task: 'ABC-1' }))!.result as { isError?: boolean }
    expect(other.isError).toBe(true)
  })
})

describe('a question refused in unattended mode is kept on its task (BTN-2408)', () => {
  /** A tracker that records the writes; `fail` — the write that throws. */
  const keeping = (labels: string[], fail?: 'comment' | 'relabel') => {
    const writes: string[] = []
    const log: string[] = []
    const failing = { on: fail }
    const write = async (kind: 'comment' | 'relabel', line: string) => {
      if (failing.on === kind) throw new Error(`${kind} failed`)
      writes.push(line)
    }
    const tracker = {
      vocabulary: async () => ({ statuses: [], labels, milestones: [] }),
      editor: {
        comment: async (id: string, body: string) => (await write('comment', `comment ${id}: ${body}`), 'c1'),
        relabel: async (id: string, change: { add: string[] }) => (await write('relabel', `label ${id}: ${change.add.join(', ')}`), change.add),
        set: async () => (writes.push('set'), true),
      },
    } as unknown as Tracker
    const tasks = new TasksMcp({
      db: undefined as never,
      readers: () => [{ id: 'p1', project: 'p1', prefix: 'ABC' }],
      run: async <T>(_reader: string, work: (each: Tracker) => Promise<T>) => work(tracker),
      rulesOf: () => DEFAULT_RULES,
      modelOf: () => null,
      refresh: async () => undefined,
      log: (line: string) => log.push(line),
      unattended: () => ({ steps: STEPS, language: 'en' }),
    } as unknown as TasksDeps, '1')
    const refused = async (args: Record<string, unknown>, scope = CHAIN) => {
      const reply = (await tasks.handle(call(args), scope))!.result as { content: { text: string }[]; isError?: boolean }
      expect(reply.isError).toBe(true)
      return reply.content[0]!.text
    }
    return { writes, log, failing, refused }
  }

  it('comments the question with its options and puts the question label, and never moves the status', async () => {
    const { writes, refused } = keeping(['Bug', 'question'])
    const text = await refused({ questions: [question()] })
    expect(writes).toHaveLength(2)
    expect(writes[0]).toMatch(/^comment ABC-1: [^]*Which colour\?[^]*1\. Red — About Red\n2\. Blue/)
    expect(writes[1]).toBe('label ABC-1: question')
    expect(text).toMatch(/already on the task as a comment, and so is the label "question"/)
    expect(text).toContain(STEPS)
  })

  it('ends on what is left to the session: its task by key moved to Backlog, since "already on the task" alone reads as done', async () => {
    const text = await keeping(['Question']).refused({ questions: [question()] })
    const last = text.slice(text.indexOf(STEPS) + STEPS.length)
    expect(last).toMatch(/already on the task[^]*not put off yet[^]*`task_update` with `key: "ABC-1"` and `status: "Backlog"`/)
  })

  it('comments a repeated question once, a new one beside it alone', async () => {
    const { writes, refused } = keeping([])
    await refused({ questions: [question()] })
    expect(await refused({ questions: [question()] })).toMatch(/already on the task/)
    expect(writes).toHaveLength(1)
    await refused({ questions: [question(), question({ question: 'Which size?' })] })
    expect(writes).toHaveLength(2)
    expect(writes[1]).toContain('Which size?')
    expect(writes[1]).not.toContain('Which colour?')
  })

  it('names no label where the tracker has no question label or refuses it', async () => {
    expect(await keeping(['Bug']).refused({ questions: [question()] })).toMatch(/already on the task as a comment(?!, and so is the label)/)
    const broken = keeping(['Question'], 'relabel')
    expect(await broken.refused({ questions: [question()] })).toMatch(/already on the task as a comment(?!, and so is the label)/)
    expect(broken.log.join()).toMatch(/ABC-1.*label.*relabel failed/)
  })

  it('leaves the whole job to the session when the comment did not go, and tries again on a repeat', async () => {
    const { writes, log, failing, refused } = keeping([], 'comment')
    const text = await refused({ questions: [question()] })
    expect(text).not.toMatch(/already on the task/)
    expect(text).toContain(STEPS)
    expect(log.join()).toMatch(/ABC-1.*comment failed/)
    failing.on = undefined
    expect(await refused({ questions: [question()] })).toMatch(/already on the task/)
    expect(writes).toHaveLength(1)
  })

  it('writes nothing for a session without a task in the tracker, or a question the card refuses', async () => {
    const { writes, refused } = keeping(['Question'])
    expect(await refused({ questions: [question()] }, { ...CHAIN, task: 'ABC-FIX' })).toMatch(/unattended/i)
    await refused({ questions: [] })
    expect(writes).toEqual([])
  })
})

describe('ask_user on a machine', () => {
  const machine = (forwarded: string[] | null) =>
    new MachineTasks({
      forward: async (request: { path: string }) => (forwarded === null ? undefined : (forwarded.push(request.path), { status: 200, headers: {}, body: '{"jsonrpc":"2.0","id":1,"result":{}}' })),
      keep: async () => undefined,
      delivered: async () => undefined,
      folderOf: () => null,
      attachmentLimit: () => 1,
      briefOf: () => undefined,
      version: '1',
    } as unknown as MachineTasksDeps)

  it('carries the sign of the address to the hub', async () => {
    const paths: string[] = []
    await machine(paths).handle(call({ questions: [question()] }), CHAIN)
    await machine(paths).handle(call({ questions: [question()] }), CHAT)
    expect(paths).toEqual(['/tasks/p1?task=ABC-1&ask=1', '/tasks/p1?ask=1'])
    expect(tasksPathOf({ project: 'p1', task: 'ABC-1' })).toBe('/tasks/p1?task=ABC-1')
  })

  it('takes a question with the hub away: the transcript holds it, nothing has to reach the hub', async () => {
    const result = async (args: Record<string, unknown>) => (await machine(null).handle(call(args), CHAIN))!.result as { content: { text: string }[]; isError?: boolean }
    expect(await result({ questions: [question()] })).toEqual({ content: [{ type: 'text', text: AWAY_ASK }] })
    expect((await result({ questions: [] })).isError).toBe(true)
    const listed = (await machine(null).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, CHAIN))!.result as { tools: { name: string }[] }
    expect(listed.tools.map((tool) => tool.name)).toContain('ask_user')
  })
})
