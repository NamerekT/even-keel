import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES } from '../chain/rules.js'
import { fakeTask } from './fixture.js'
import { closedAtOf, diffStatuses, isOpen, issueLink, parseTaskId, runLabelOf, runLabelText, toTask, type TaskStatus, type TrackerTask, updatedAtOf } from './model.js'
import type { TrackerCard } from './card.js'
import { trackerOf, type TaskSource } from './source.js'

const todo: TaskStatus = { name: 'Todo', category: 'ToDo' }
const done: TaskStatus = { name: 'Done', category: 'Won' }

const raw = (id: string, fields: Partial<TrackerTask> = {}): TrackerTask => {
  const { question: _question, ...task } = fakeTask(id)
  return { ...task, ...fields }
}

describe('runLabelOf', () => {
  it('reads a run label: a provider whatever its case, the model after the bar as written, spaces around it trimmed', () => {
    expect(['Claude | opus', ' CODEX ', 'codex|gpt-6.1-sol', 'Claude | Sonnet 4', 'Copilot | gpt-6-luna'].map(runLabelOf)).toEqual([
      { provider: 'claude', model: 'opus' },
      { provider: 'codex', model: null },
      { provider: 'codex', model: 'gpt-6.1-sol' },
      { provider: 'claude', model: 'Sonnet 4' },
      { provider: 'copilot', model: 'gpt-6-luna' },
    ])
  })

  it('takes no run label from a label of an unknown provider, an empty model or an old model alias', () => {
    expect(['Gemini | pro', 'Claude |', 'Sonnet', 'Opus', 'Bug | fix'].map(runLabelOf)).toEqual([null, null, null, null, null])
  })
})

describe('runLabelText', () => {
  it('names the provider as the page does, OpenCode in its own case, the rest capitalised', () => {
    expect(runLabelText({ provider: 'opencode', model: 'opencode/big-pickle' })).toBe('OpenCode | opencode/big-pickle')
    expect(runLabelText({ provider: 'opencode', model: null })).toBe('OpenCode')
    expect(runLabelText({ provider: 'claude', model: 'opus' })).toBe('Claude | opus')
    expect(runLabelText({ provider: 'codex', model: null })).toBe('Codex')
  })

  it('writes a label its reading takes back', () => {
    expect(runLabelOf(runLabelText({ provider: 'opencode', model: 'opencode/big-pickle' }))).toEqual({ provider: 'opencode', model: 'opencode/big-pickle' })
  })
})

describe('toTask', () => {
  it('keeps a run label as a plain label: the run of a task is not the tracker\'s', () => {
    expect(toTask(raw('ABC-1', { labels: ['Claude | opus'] }))).not.toHaveProperty('runLabels')
  })

  it('marks a task carrying the question label, whatever its case and spacing', () => {
    const tasks = [['Вопрос'], ['Bug'], [' вопрос ']].map((labels, index) => toTask(raw(`ABC-${index + 1}`, { labels })))
    expect(tasks.map((task) => task.question)).toEqual([true, false, true])
  })

  it('takes the English question label as well', () => {
    const tasks = [['Question'], [' question '], ['Questions']].map((labels, index) => toTask(raw(`ABC-${index + 1}`, { labels })))
    expect(tasks.map((task) => task.question)).toEqual([true, true, false])
  })

  it('keeps the labels trimmed, once each whatever the case', () => {
    expect(toTask(raw('ABC-1', { labels: [' Вручную ', 'Bug', 'вручную', ' '] })).labels).toEqual(['Вручную', 'Bug'])
  })
})

describe('parseTaskId', () => {
  it('splits a task id into the project and the number', () => {
    expect(parseTaskId('ABC-12')).toEqual({ project: 'ABC', number: 12 })
    expect(parseTaskId('ABC-0')).toBeNull()
    expect(parseTaskId('ABC-x')).toBeNull()
    expect(parseTaskId('abc')).toBeNull()
  })
})

describe('issueLink', () => {
  it('fills the task id and its number into the template', () => {
    expect(issueLink('https://github.com/example/repo/issues/{number}', 'ABC-12')).toBe('https://github.com/example/repo/issues/12')
    expect(issueLink('https://huly.example.com/browse/{id}', 'ABC-12')).toBe('https://huly.example.com/browse/ABC-12')
    expect(issueLink(null, 'ABC-12')).toBeNull()
    expect(issueLink('https://huly.example.com/browse/{id}', 'ABC-FIX')).toBeNull()
  })
})

describe('isOpen', () => {
  it('treats Won and Lost as closed and everything else as open', () => {
    expect(isOpen({ name: 'Backlog', category: 'UnStarted' })).toBe(true)
    expect(isOpen({ name: 'In Review', category: 'Active' })).toBe(true)
    expect(isOpen({ name: 'Done', category: 'Won' })).toBe(false)
    expect(isOpen({ name: 'Canceled', category: 'Lost' })).toBe(false)
  })
})

describe('diffStatuses', () => {
  const task = (id: string, status: TaskStatus) => fakeTask(id, { status })

  it('reports a status that moved', () => {
    const known = new Map([['ABC-1', todo]])
    expect(diffStatuses(known, [task('ABC-1', done)], ['ABC-1'])).toEqual([{ id: 'ABC-1', from: todo, to: done }])
  })

  it('stays quiet when nothing moved', () => {
    const known = new Map([['ABC-1', todo]])
    expect(diffStatuses(known, [task('ABC-1', { ...todo })], ['ABC-1'])).toEqual([])
  })

  it('reports a task seen for the first time', () => {
    expect(diffStatuses(new Map(), [task('ABC-1', todo)], ['ABC-1'])).toEqual([{ id: 'ABC-1', from: null, to: todo }])
  })

  it('reports a watched task that vanished from the tracker', () => {
    const known = new Map([['ABC-1', todo]])
    expect(diffStatuses(known, [], ['ABC-1'])).toEqual([{ id: 'ABC-1', from: todo, to: null }])
  })

  it('ignores tasks that are no longer watched', () => {
    const known = new Map([['ABC-1', todo]])
    expect(diffStatuses(known, [], [])).toEqual([])
  })
})

describe('trackerOf', () => {
  const source = (tasks: TrackerTask[]): TaskSource & { asked: TaskStatus[] } => {
    const asked: TaskStatus[] = []
    return {
      asked,
      async chainTasks(_project, open) {
        for (const status of [todo, done]) if (open(status)) asked.push(status)
        return { tasks, statuses: ['Todo', 'Done'] }
      },
      tasks: async () => tasks,
      close: async () => {},
    }
  }

  it('leaves parents out of the chain, derives labels and asks for open statuses by the rules', async () => {
    const adapter = source([raw('ABC-1', { subtasks: 2 }), raw('ABC-2', { parent: 'ABC-1', labels: ['Claude | sonnet'] })])
    const { tasks, parents, unknownStatuses } = await trackerOf(adapter).chainTasks('ABC', { ...DEFAULT_RULES, active: ['Review'] })
    expect(tasks.map((task) => [task.id, task.labels])).toEqual([['ABC-2', ['Claude | sonnet']]])
    expect(parents.map((task) => task.id)).toEqual(['ABC-1'])
    expect(unknownStatuses).toEqual(['Review'])
    expect(adapter.asked).toEqual([todo])
  })

  it('gives each task the line of open parents above it, a closed parent ending it (BTN-1235)', async () => {
    const adapter = source([
      raw('ABC-1', { subtasks: 1 }),
      raw('ABC-2', { subtasks: 1, parent: 'ABC-1' }),
      raw('ABC-3', { parent: 'ABC-2' }),
      raw('ABC-4', { subtasks: 1, status: done }),
      raw('ABC-5', { parent: 'ABC-4' }),
      raw('ABC-6'),
    ])
    const { tasks, parents } = await trackerOf(adapter).chainTasks('ABC', DEFAULT_RULES)
    expect(tasks.map((task) => [task.id, task.ancestors])).toEqual([
      ['ABC-3', ['ABC-2', 'ABC-1']],
      ['ABC-5', []],
      ['ABC-6', undefined],
    ])
    expect(parents.map((task) => [task.id, task.ancestors])).toEqual([
      ['ABC-1', undefined],
      ['ABC-2', ['ABC-1']],
    ])
  })

  it('keeps parents among tasks asked for by id', async () => {
    expect((await trackerOf(source([raw('ABC-1', { subtasks: 2 })])).tasks(['ABC-1'])).map((task) => task.id)).toEqual(['ABC-1'])
  })

  it('leaves closed parents out of the parents and gives them apart for the page', async () => {
    const adapter = source([raw('ABC-1', { subtasks: 2, status: done })])
    const read = await trackerOf(adapter).chainTasks('ABC', DEFAULT_RULES)
    expect(read.parents).toEqual([])
    expect(read.closedParents.map((task) => task.id)).toEqual(['ABC-1'])
  })

  it('passes the optional brief, completion and subtasks through only when the adapter has them', async () => {
    const plain = trackerOf(source([]))
    expect(plain.brief).toBeUndefined()
    expect(plain.complete).toBeUndefined()
    expect(plain.children).toBeUndefined()

    const completed: string[] = []
    const full = trackerOf({
      ...source([]),
      brief: async (id) => ({ title: `Title of ${id}`, description: '' }),
      complete: async (id) => completed.push(id) > 0,
      children: async (id) => [raw('ABC-2', { parent: id, labels: ['Codex'] })],
    })
    expect(await full.brief!('ABC-1')).toEqual({ title: 'Title of ABC-1', description: '' })
    expect(await full.complete!('ABC-1')).toBe(true)
    expect(completed).toEqual(['ABC-1'])
    expect((await full.children!('ABC-1')).map((task) => [task.id, task.labels])).toEqual([['ABC-2', ['Codex']]])
  })

  describe('brief with the ancestors (BTN-1398)', () => {
    const tree = (tasks: TrackerTask[], extra: Partial<TaskSource> = {}): TaskSource => ({
      ...source([]),
      tasks: async (ids) => tasks.filter((task) => ids.includes(task.id)),
      brief: async (id) => ({ title: `Title of ${id}`, description: `Text of ${id}`, ...(id === 'ABC-1' ? { files: [{ name: 'mock.png', path: 'D:\\files\\1' }] } : {}) }),
      ...extra,
    })
    const card = (attachments: number) => ({ attachments: Array.from({ length: attachments }, (_, n) => ({ file: `${n}`, name: `${n}.png`, type: '', size: 0, url: null })) }) as unknown as TrackerCard

    it('gives the parents root first, with the files the brief gives and a mark where only the card has attachments', async () => {
      const cards: string[] = []
      const adapter = tree([raw('ABC-1', { subtasks: 1 }), raw('ABC-2', { subtasks: 1, parent: 'ABC-1' }), raw('ABC-3', { parent: 'ABC-2' })], {
        card: async (id) => {
          cards.push(id)
          return card(id === 'ABC-2' ? 2 : 0)
        },
      })
      expect(await trackerOf(adapter).brief!('ABC-3')).toEqual({
        title: 'Title of ABC-3',
        description: 'Text of ABC-3',
        ancestors: [
          { id: 'ABC-1', title: 'Title of ABC-1', description: 'Text of ABC-1', files: [{ name: 'mock.png', path: 'D:\\files\\1' }] },
          { id: 'ABC-2', title: 'Title of ABC-2', description: 'Text of ABC-2', attached: true },
        ],
      })
      expect(cards).toEqual(['ABC-2'])
    })

    it('gives no ancestors to a task without a parent, and stops on a loop or a parent the tracker does not have', async () => {
      expect(await trackerOf(tree([raw('ABC-3')])).brief!('ABC-3')).toEqual({ title: 'Title of ABC-3', description: 'Text of ABC-3' })
      expect((await trackerOf(tree([raw('ABC-3', { parent: 'ABC-9' })])).brief!('ABC-3')).ancestors).toBeUndefined()
      const loop = tree([raw('ABC-2', { parent: 'ABC-3' }), raw('ABC-3', { parent: 'ABC-2' })])
      expect((await trackerOf(loop).brief!('ABC-3')).ancestors?.map((each) => each.id)).toEqual(['ABC-2'])
    })
  })
})

describe('closedAtOf', () => {
  const done: TaskStatus = { name: 'Done', category: 'Won' }
  it('dates a closed task in ISO, whatever form the tracker writes', () => {
    expect(closedAtOf(done, '2026-01-01T10:00:00.000+0000')).toEqual({ closedAt: '2026-01-01T10:00:00.000Z' })
    expect(closedAtOf({ name: 'Canceled', category: 'Lost' }, '2026-01-01T10:00:00Z')).toEqual({ closedAt: '2026-01-01T10:00:00.000Z' })
  })
  it('gives nothing for an open task, a missing or an unreadable time', () => {
    expect(closedAtOf({ name: 'Todo', category: 'ToDo' }, '2026-01-01T10:00:00Z')).toEqual({})
    expect(closedAtOf(done, null)).toEqual({})
    expect(closedAtOf(done, undefined)).toEqual({})
    expect(closedAtOf(done, 'soon')).toEqual({})
  })
})

describe('updatedAtOf', () => {
  it("dates a task's last change in ISO, and gives nothing for a missing or an unreadable time (BTN-2103)", () => {
    expect(updatedAtOf('2026-01-01T10:00:00.000+0000')).toEqual({ updatedAt: '2026-01-01T10:00:00.000Z' })
    expect(updatedAtOf(Date.UTC(2026, 0, 1, 10))).toEqual({ updatedAt: '2026-01-01T10:00:00.000Z' })
    expect(updatedAtOf(null)).toEqual({})
    expect(updatedAtOf(undefined)).toEqual({})
    expect(updatedAtOf('soon')).toEqual({})
  })
})
