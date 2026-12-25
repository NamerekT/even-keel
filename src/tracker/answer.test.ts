import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_RULES, type ChainRules } from '../chain/rules.js'
import type { TrackerCard } from './card.js'
import { taskControl } from './control.js'
import { changedLabels } from './labels.js'
import { TrackerLink } from './link.js'
import { toTask, type TaskStatus } from './model.js'
import { trackerOf, type TaskSource } from './source.js'

const BACKLOG: TaskStatus = { name: 'Backlog', category: 'UnStarted' }
const TODO: TaskStatus = { name: 'Todo', category: 'ToDo' }

/** A tracker with one task on it, in the backlog under a question by default. */
function board(options: { status?: TaskStatus; labels?: string[]; comments?: string[]; rules?: ChainRules; stored?: (text: string) => string } = {}) {
  const task = { status: options.status ?? BACKLOG, labels: options.labels ?? ['UI', 'question'], comments: options.comments ?? ['Which of the two?'] }
  const steps: string[] = []
  const refuse: { comment?: string; relabel?: string; ready?: string } = {}
  const head = () => ({ id: 'APP-1', title: 'Example', status: task.status, blockedBy: [], parent: null, milestone: null, priority: 'none' as const, labels: [...task.labels] })
  const stored = options.stored ?? ((text: string) => text)
  const step = (name: 'comment' | 'relabel' | 'ready') => {
    if (refuse[name] !== undefined) throw new Error(refuse[name])
    steps.push(name)
  }
  const source: TaskSource = {
    chainTasks: async () => ({ tasks: [], statuses: [] }),
    tasks: async () => [],
    close: async () => {},
    card: async (): Promise<TrackerCard> => ({
      ...head(), blockedBy: [], description: '', blocks: [], related: [], attachments: [],
      comments: task.comments.map((text, index) => ({ author: null, at: index, text })),
    }),
    comment: async (_id, body) => {
      step('comment')
      task.comments.push(stored(body))
      return String(task.comments.length)
    },
    relabel: async (_id, change) => {
      step('relabel')
      return (task.labels = changedLabels(task.labels, change))
    },
    ready: async () => {
      step('ready')
      if (task.status.category !== 'UnStarted') return null
      return (task.status = TODO)
    },
  }
  let listed = [toTask({ ...head(), subtasks: 0, estimate: null })]
  const link = new TrackerLink({ name: 'example', connect: async () => trackerOf(source), timeoutMs: 1000 })
  const control = taskControl({
    configuredProject: () => 'owner', live: () => false,
    linkFor: () => link, readerFor: () => 'feed', rulesOf: () => options.rules ?? DEFAULT_RULES,
    refreshers: new Map(), readerTasks: { get: () => listed, set: (_reader, tasks) => { listed = tasks }, setTasks: () => {} },
    refreshProject: async () => true, pollReviews: async () => {}, setRun: () => {}, broadcast: () => {},
    runSettings: () => { throw new Error('not asked') },
  })
  return { control, task, steps, refuse, source, listed: () => listed[0]! }
}

const code = (value: string) => ({ notice: { code: value, params: { task: 'APP-1' } } })

describe('the answer to a question left in a task (BTN-2431)', () => {
  it('writes the answer, then takes the question label off, then moves the task: no session starts before the answer is there', async () => {
    const { control, task, steps, listed } = board()
    await control.answer('APP-1', '  The second one. \n')
    expect(steps).toEqual(['comment', 'relabel', 'ready'])
    expect(task).toEqual({ status: TODO, labels: ['UI'], comments: ['Which of the two?', 'The second one.'] })
    expect(listed()).toMatchObject({ status: TODO, labels: ['UI'], question: false })
  })

  it('changes nothing when the comment is refused', async () => {
    const { control, task, refuse } = board()
    refuse.comment = 'HTTP 403'
    await expect(control.answer('APP-1', 'The second one.')).rejects.toMatchObject(code('task.answerFailed'))
    expect(task).toEqual({ status: BACKLOG, labels: ['UI', 'question'], comments: ['Which of the two?'] })
  })

  it.each(['relabel', 'ready'] as const)('says the answer is kept when "%s" is refused, and a second press does only what is left', async (step) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { control, task, refuse } = board()
    refuse[step] = 'HTTP 403'
    await expect(control.answer('APP-1', 'The second one.')).rejects.toMatchObject(code('task.answerKept'))
    delete refuse[step]
    await control.answer('APP-1', 'The second one.')
    expect(task).toEqual({ status: TODO, labels: ['UI'], comments: ['Which of the two?', 'The second one.'] })
    // The same answer from another tab, late.
    await control.answer('APP-1', 'The second one.')
    expect(task.comments).toHaveLength(2)
  })

  it('knows its comment where the tracker keeps the Markdown another way, and an answer without a letter', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { control, task, refuse } = board({ stored: (text) => text.replaceAll('- ', '* ').replaceAll('**', '__') })
    refuse.ready = 'HTTP 500'
    for (const text of ['- **второй**\n- и третий', '👍']) {
      const before = task.comments.length
      await control.answer('APP-1', text).catch(() => {})
      await control.answer('APP-1', text).catch(() => {})
      expect(task.comments).toHaveLength(before + 1)
    }
  })

  it('writes the same words again to a later question', async () => {
    const { control, task } = board({ comments: ['Which of the two?', '2', 'And the colour?'] })
    await control.answer('APP-1', '2')
    expect(task.comments).toEqual(['Which of the two?', '2', 'And the colour?', '2'])
  })

  it('lets in a task the question label alone keeps out, and puts the entry label on one that lacks it', async () => {
    const kept = board({ status: TODO, rules: { ...DEFAULT_RULES, excludedLabels: ['Question'] } })
    await kept.control.answer('APP-1', 'Yes')
    expect(kept.steps).toEqual(['comment', 'relabel'])
    const labelled = board({ status: TODO, rules: { ...DEFAULT_RULES, requiredLabels: ['Agent'], excludedLabels: ['Question'] } })
    await labelled.control.answer('APP-1', 'Yes')
    expect(labelled.task.labels).toEqual(['UI', 'Agent'])
  })

  it('refuses an answer to a task that waits for none any more, and an empty one', async () => {
    const { control, task, steps } = board({ status: TODO, labels: ['UI'] })
    await expect(control.answer('APP-1', 'Yes')).rejects.toMatchObject(code('task.notAsking'))
    await expect(control.answer('APP-1', '  ')).rejects.toMatchObject({ notice: { code: 'request.required' } })
    expect(steps).toEqual([])
    expect(task.comments).toHaveLength(1)
  })

  it('refuses where the tracker keeps no comments', async () => {
    const { control, source } = board()
    delete source.comment
    await expect(control.answer('APP-1', 'Yes')).rejects.toMatchObject(code('task.cannotAnswer'))
  })
})
