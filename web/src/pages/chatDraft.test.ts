// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftKey, isBlank, knownSessions, knownTasks, staleDrafts } from './chatDraft.js'
import { FakeDraftDatabase } from './draftStorage.fixture.js'
import { draftCopies, keepDraftCopy } from './draftText.js'

const NOW = Date.parse('2026-10-22T12:00:00.000Z')
const HOUR = 3_600_000

const saved = (id: string, hoursAgo: number) => ({ id, savedAt: NOW - hoursAgo * HOUR })

describe('isBlank', () => {
  it('is blank without text and files', () => {
    expect(isBlank({ text: '', files: [] })).toBe(true)
  })

  it('keeps whitespace a user typed only while there is something else', () => {
    expect(isBlank({ text: '  \n', files: [] })).toBe(true)
    expect(isBlank({ text: 'hello', files: [] })).toBe(false)
  })

  it('is not blank with a file alone', () => {
    expect(isBlank({ text: '', files: [new File(['x'], 'one.txt')] })).toBe(false)
  })
})

describe('draftKey', () => {
  it('names a task by its project, since a task key alone is not unique', () => {
    expect(draftKey('p1', 'ABC-1')).not.toBe(draftKey('p2', 'ABC-1'))
    expect(draftKey('p1', 'ABC-1')).toBe(draftKey('p1', 'ABC-1'))
  })
})

describe('staleDrafts', () => {
  it('drops the drafts of tasks or sessions the state no longer has', () => {
    expect(staleDrafts([saved('gone', 48), saved('live', 48)], new Set(['live']), NOW)).toEqual(['gone'])
  })

  it('keeps a fresh draft of an unknown one: the state may not have read it yet', () => {
    expect(staleDrafts([saved('new', 1)], new Set(), NOW)).toEqual([])
  })

  it('keeps an old draft of a known one', () => {
    expect(staleDrafts([saved('live', 24 * 30)], new Set(['live']), NOW)).toEqual([])
  })
})

describe('knownSessions', () => {
  it('takes the live sessions and those of every task', () => {
    const state = {
      sessions: [{ sessionId: 'a' }],
      taskSessions: { t1: [{ sessionId: 'b' }, { sessionId: 'c' }], t2: [] },
    }
    expect([...knownSessions(state)].sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('knownTasks', () => {
  it('takes the tasks of the state, closed ones too, and every task that had a session', () => {
    const state = {
      tasks: [{ id: 'A-1' }, { id: 'A-2' }],
      taskSessions: { 'A-3': [{ sessionId: 'b' }], 'fix-main-1': [] },
    }
    expect([...knownTasks(state)].sort()).toEqual(['A-1', 'A-2', 'A-3', 'fix-main-1'])
  })
})

describe('pruneDrafts', () => {
  let database: FakeDraftDatabase
  let pruneDrafts: typeof import('./chatDraft.js').pruneDrafts
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    database = new FakeDraftDatabase()
    vi.stubGlobal('indexedDB', database.factory)
    localStorage.clear()
    // The module keeps its connection: one opened before is to another test's database.
    vi.resetModules()
    ;({ pruneDrafts } = await import('./chatDraft.js'))
  })
  afterEach(() => vi.useRealTimers())

  const keep = (task: string, hoursAgo: number) => {
    const key = draftKey('p1', task)
    const savedAt = NOW - hoursAgo * HOUR
    database.drafts.set(key, { key, task, text: task, files: [], savedAt })
    keepDraftCopy({ key, task, text: task, files: [], at: savedAt })
  }
  const left = () => [...database.drafts.values()].map((draft) => draft.task).sort()
  const copies = () => draftCopies().map((copy) => copy.task).sort()

  it('keeps the old draft of a project chat while the chat is there or may be, and drops that of a gone task', async () => {
    for (const id of ['A-1', 'gone', 'chat-1', 'chat-unread']) keep(id, 25)
    const asked: string[] = []
    await pruneDrafts(new Set(['A-1']), new Set(), async (id) => {
      asked.push(id)
      return id === 'gone'
    })
    expect(left()).toEqual(['A-1', 'chat-1', 'chat-unread'])
    expect(copies()).toEqual(['A-1', 'chat-1', 'chat-unread'])
    expect(asked.sort()).toEqual(['chat-1', 'chat-unread', 'gone'])
  })

  it('leaves a draft typed lately, by its copy too, and drops an old copy left without a draft', async () => {
    keep('fresh', 1)
    keep('typed-now', 25)
    keepDraftCopy({ key: draftKey('p1', 'typed-now'), task: 'typed-now', text: 'more', files: [], at: NOW })
    keepDraftCopy({ key: draftKey('p1', 'copy-only'), task: 'copy-only', text: 'x', files: [], at: NOW - 25 * HOUR })
    await pruneDrafts(new Set(), new Set(), async () => true)
    expect(left()).toEqual(['fresh', 'typed-now'])
    expect(copies()).toEqual(['fresh', 'typed-now'])
  })

  it('gives a copy to a draft saved before there were copies, so its chat opens on the text at once (BTN-2128)', async () => {
    keep('A-1', 25)
    localStorage.clear()
    await pruneDrafts(new Set(['A-1']), new Set(), async () => false)
    expect(draftCopies()).toEqual([{ key: draftKey('p1', 'A-1'), task: 'A-1', text: 'A-1', files: [], at: NOW - 25 * HOUR }])
  })
})
