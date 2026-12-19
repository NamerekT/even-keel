import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArchivePage } from '../../../src/state.js'
import { fakeTask } from '../../../src/tracker/fixture.js'
import type { Task } from '../../../src/tracker/model.js'
import { ArchiveFeed, type ArchiveReads } from './archiveFeed.js'

interface Asked {
  after: string | null
  focus?: string
  give: (page: ArchivePage) => void
  fail: () => void
}

let asked: Asked[]
let kept: { ids: string[]; give: (tasks: Task[]) => void; fail: () => void }[]
let feed: ArchiveFeed
let warn: ReturnType<typeof vi.spyOn>

const reads: ArchiveReads = {
  page: (after, focus) =>
    new Promise((resolve, reject) => {
      asked.push({ after, ...(focus !== undefined && { focus }), give: resolve, fail: () => reject(new Error('no answer')) })
    }),
  has: (ids) => new Promise((resolve, reject) => kept.push({ ids, give: resolve, fail: () => reject(new Error('no answer')) })),
}

const done = { name: 'Done', category: 'Won' as const }
const task = (number: number, closedAt?: string): Task => fakeTask(`T-${number}`, { status: done, ...(closedAt !== undefined && { closedAt }) })
/** `count` tasks numbered down from `from`. */
const tasks = (from: number, count: number): Task[] => Array.from({ length: count }, (_, index) => task(from - index))
const ids = (list: readonly Task[]) => list.map((each) => each.id)
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}
const answer = async (index: number, page: ArchivePage) => {
  asked[index]!.give(page)
  await settle()
}
const opened = async () => {
  void feed.press(16, 'open')
  await settle()
  await answer(0, { tasks: tasks(300, 64), next: 'a' })
}

beforeEach(() => {
  asked = []
  kept = []
  feed = new ArchiveFeed(reads)
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => warn.mockRestore())

describe('press', () => {
  it('asks for one page and spins its button until it comes', async () => {
    const pressed = vi.fn()
    void feed.press(11, 'open').then(pressed)
    await settle()
    expect(asked.map((each) => each.after)).toEqual([null])
    expect(feed.busy).toBe('open')
    expect(pressed).not.toHaveBeenCalled()
    await answer(0, { tasks: tasks(300, 64), next: 'a' })
    expect(feed.busy).toBe(null)
    expect(feed.tasks).toHaveLength(64)
    expect(feed.spare).toBe(0)
    expect(pressed).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(1)
  })

  it('asks nothing while the loaded rows are enough', async () => {
    await opened()
    await feed.press(0, 'more')
    expect(asked).toHaveLength(1)
    expect(feed.busy).toBe(null)
  })

  it('asks on past short pages, from the cursor of the last one, without a repeated task', async () => {
    void feed.press(16, 'open')
    await settle()
    await answer(0, { tasks: tasks(300, 10), next: 'a' })
    expect(asked.map((each) => each.after)).toEqual([null, 'a'])
    await answer(1, { tasks: tasks(292, 10), next: 'b' })
    expect(ids(feed.tasks)).toEqual(ids(tasks(300, 18)))
    expect(feed.busy).toBe(null)
  })

  it('stops at the end of the archive', async () => {
    void feed.press(16, 'open')
    await settle()
    await answer(0, { tasks: tasks(300, 3), next: null })
    expect([feed.busy, feed.next]).toEqual([null, null])
    await feed.press(16, 'more')
    expect(asked).toHaveLength(1)
  })

  it('keeps what came before a failure and asks from there at the next press', async () => {
    void feed.press(16, 'open')
    await settle()
    await answer(0, { tasks: tasks(300, 10), next: 'a' })
    asked[1]!.fail()
    await settle()
    expect([feed.busy, feed.tasks.length]).toEqual([null, 10])
    feed.ahead()
    await settle()
    expect(asked).toHaveLength(2)
    void feed.press(16, 'more')
    await settle()
    expect(asked[2]!.after).toBe('a')
  })

  it('gives up after eight pages that bring too little', async () => {
    void feed.press(16, 'open')
    for (let index = 0; index < 8; index++) {
      await settle()
      await answer(index, { tasks: [], next: `c${index}` })
    }
    expect([asked.length, feed.busy]).toEqual([8, null])
    feed.ahead()
    await settle()
    expect(asked).toHaveLength(8)
  })
})

describe('ahead', () => {
  it('brings the next page on its own, off every button, and holds its rows back from the view', async () => {
    await opened()
    feed.ahead()
    await settle()
    expect([asked.length, feed.busy]).toEqual([2, null])
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect([feed.tasks.length, feed.spare, feed.busy]).toEqual([128, 64, null])
  })

  it('never has two requests on their way', async () => {
    await opened()
    feed.ahead()
    feed.ahead()
    feed.ahead()
    await settle()
    expect(asked).toHaveLength(2)
  })

  it('lets a press wait for the request under way with a spinner, and sends no second one', async () => {
    await opened()
    feed.ahead()
    await settle()
    const pressed = vi.fn()
    void feed.press(16, 'more').then(pressed)
    await settle()
    expect([asked.length, feed.busy]).toEqual([2, 'more'])
    expect(pressed).not.toHaveBeenCalled()
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect([asked.length, feed.busy, feed.spare]).toEqual([2, null, 0])
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  it('lets a press ask on when the request under way brought too little', async () => {
    await opened()
    feed.ahead()
    await settle()
    void feed.press(16, 'more')
    await answer(1, { tasks: tasks(236, 5), next: 'b' })
    expect([asked.length, asked[2]!.after, feed.busy]).toEqual([3, 'b', 'more'])
    await answer(2, { tasks: tasks(231, 64), next: 'c' })
    expect([feed.busy, feed.spare]).toEqual([null, 0])
  })

  it('tries no more on its own after a failure, and again after a press', async () => {
    await opened()
    feed.ahead()
    await settle()
    asked[1]!.fail()
    await settle()
    expect([feed.busy, feed.tasks.length]).toEqual([null, 64])
    feed.ahead()
    await settle()
    expect(asked).toHaveLength(2)
    await feed.press(0, 'more')
    feed.ahead()
    await settle()
    expect(asked[2]!.after).toBe('a')
  })

  it('asks for the page again at a press that waited for its failure', async () => {
    await opened()
    feed.ahead()
    await settle()
    void feed.press(16, 'more')
    asked[1]!.fail()
    await settle()
    expect([asked.length, asked[2]!.after, feed.busy]).toEqual([3, 'a', 'more'])
  })

  it('asks nothing past the end of the archive', async () => {
    void feed.press(16, 'open')
    await settle()
    await answer(0, { tasks: tasks(300, 20), next: null })
    feed.ahead()
    await settle()
    expect(asked).toHaveLength(1)
  })

  it('asks on only past empty pages', async () => {
    await opened()
    feed.ahead()
    await settle()
    await answer(1, { tasks: [], next: 'b' })
    expect(asked[2]!.after).toBe('b')
    await answer(2, { tasks: tasks(236, 2), next: 'c' })
    expect([asked.length, feed.spare]).toEqual([3, 2])
  })
})

describe('seek', () => {
  it('pages on to the task of a link once, and shows what came', async () => {
    feed.seek('T-100')
    feed.seek('T-100')
    await settle()
    expect(asked).toMatchObject([{ after: null, focus: 'T-100' }])
    await answer(0, { tasks: tasks(300, 201), next: 'a' })
    expect([feed.tasks.length, feed.spare, feed.busy]).toEqual([201, 0, null])
    feed.seek('T-100')
    await settle()
    expect(asked).toHaveLength(1)
  })

  it('waits for the background request and asks nothing when that brought the task', async () => {
    await opened()
    feed.ahead()
    await settle()
    feed.seek('T-230')
    await settle()
    expect(asked).toHaveLength(2)
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect([asked.length, feed.spare]).toEqual([2, 0])
  })

  it('goes on from the cursor of the background request when that did not bring it', async () => {
    await opened()
    feed.ahead()
    feed.seek('T-100')
    await settle()
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect(asked[2]).toMatchObject({ after: 'b', focus: 'T-100' })
    await answer(2, { tasks: tasks(172, 73), next: 'c' })
    expect([feed.tasks.length, feed.spare]).toEqual([201, 0])
  })

  it('holds back the rows of a search that did not find the task', async () => {
    feed.seek('T-999')
    await settle()
    await answer(0, { tasks: tasks(300, 64), next: null })
    expect([feed.tasks.length, feed.spare]).toEqual([64, 64])
  })
})

describe('depart', () => {
  it('leaves a task to the server while nothing was asked', async () => {
    feed.depart([task(301)])
    await settle()
    expect([feed.tasks.length, kept.length]).toEqual([0, 0])
  })

  it('puts the task by its close time at once and keeps it when it is of the archive', async () => {
    void feed.press(16, 'open')
    await settle()
    await answer(0, { tasks: [task(9, '2026-12-09T10:00:00Z'), task(5, '2026-12-05T10:00:00Z')], next: 'a' })
    asked[1]!.give({ tasks: [], next: null })
    await settle()
    feed.depart([task(7, '2026-12-07T10:00:00Z')])
    expect(ids(feed.tasks)).toEqual(['T-9', 'T-7', 'T-5'])
    await settle()
    expect(kept[0]!.ids).toEqual(['T-7'])
    kept[0]!.give([task(7, '2026-12-07T10:00:00Z')])
    await settle()
    expect(ids(feed.tasks)).toEqual(['T-9', 'T-7', 'T-5'])
  })

  it('puts an undated task first', async () => {
    await opened()
    feed.depart([task(400)])
    expect(feed.tasks[0]!.id).toBe('T-400')
  })

  it('takes the task out again when the server says it belongs elsewhere', async () => {
    await opened()
    feed.depart([task(400), task(401)])
    await settle()
    kept[0]!.give([task(401)])
    await settle()
    expect(feed.tasks).toHaveLength(65)
    expect(feed.tasks[0]!.id).toBe('T-401')
  })

  it('keeps the task when the question fails', async () => {
    await opened()
    feed.depart([task(400)])
    await settle()
    kept[0]!.fail()
    await settle()
    expect(feed.tasks[0]!.id).toBe('T-400')
  })

  it('does not double a task a page brings too, nor one loaded already', async () => {
    await opened()
    feed.depart([task(300), task(230)])
    await settle()
    kept[0]!.give([task(300), task(230)])
    feed.ahead()
    await settle()
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect(feed.tasks).toHaveLength(128)
    expect(new Set(ids(feed.tasks)).size).toBe(128)
  })

  it('adds a task that left while the first page is on its way', async () => {
    void feed.press(16, 'open')
    await settle()
    feed.depart([task(301)])
    await answer(0, { tasks: tasks(300, 64), next: 'a' })
    expect(ids(feed.tasks).slice(0, 2)).toEqual(['T-301', 'T-300'])
  })

  it('is no row of the page on its way: that page is counted by its own', async () => {
    await opened()
    feed.ahead()
    await settle()
    feed.depart([task(400)])
    await answer(1, { tasks: tasks(236, 64), next: 'b' })
    expect([feed.tasks.length, feed.spare]).toEqual([129, 64])
    void feed.press(16, 'more')
    await settle()
    feed.depart([task(401)])
    await answer(2, { tasks: tasks(172, 15), next: 'c' })
    expect(asked).toHaveLength(4)
  })

  it('counts a task that lands among the rows held back with them', async () => {
    void feed.press(1, 'open')
    await settle()
    await answer(0, { tasks: [task(9, '2026-12-09T10:00:00Z')], next: 'a' })
    feed.ahead()
    await settle()
    await answer(1, { tasks: [task(5, '2026-12-05T10:00:00Z'), task(3, '2026-12-03T10:00:00Z')], next: 'b' })
    feed.depart([task(4, '2026-12-04T10:00:00Z')])
    expect([ids(feed.tasks), feed.spare]).toEqual([['T-9', 'T-5', 'T-4', 'T-3'], 3])
    await settle()
    kept[0]!.give([])
    await settle()
    expect([ids(feed.tasks), feed.spare]).toEqual([['T-9', 'T-5', 'T-3'], 2])
  })

  describe('of a task the state last had open (BTN-2189)', () => {
    const dated = async () => {
      void feed.press(2, 'open')
      await settle()
      await answer(0, { tasks: [task(9, '2026-12-09T10:00:00Z'), task(5, '2026-12-05T10:00:00Z')], next: null })
    }

    it('shows it only as the server gives it, by its close time', async () => {
      await dated()
      feed.depart([], ['T-7'])
      await settle()
      expect([ids(feed.tasks), kept[0]!.ids]).toEqual([['T-9', 'T-5'], ['T-7']])
      kept[0]!.give([task(7, '2026-12-07T10:00:00Z')])
      await settle()
      expect(ids(feed.tasks)).toEqual(['T-9', 'T-7', 'T-5'])
      expect(feed.tasks[1]!.status).toEqual(done)
    })

    it('never shows one that is not of the archive, its row from before a reopening neither', async () => {
      await dated()
      feed.depart([], ['T-7', 'T-5'])
      expect(ids(feed.tasks)).toEqual(['T-9'])
      await settle()
      kept[0]!.give([])
      await settle()
      expect(ids(feed.tasks)).toEqual(['T-9'])
    })

    it('asks of the closed and the open in one request', async () => {
      await dated()
      feed.depart([task(10, '2026-12-10T10:00:00Z')], ['T-11'])
      await settle()
      expect(kept.map((each) => each.ids)).toEqual([['T-10', 'T-11']])
      kept[0]!.give([task(10, '2026-12-10T10:00:00Z'), task(11, '2026-12-11T10:00:00Z')])
      await settle()
      expect(ids(feed.tasks)).toEqual(['T-11', 'T-10', 'T-9', 'T-5'])
    })

    it('does not double one a page brought before the answer', async () => {
      await opened()
      feed.depart([], ['T-230'])
      feed.ahead()
      await settle()
      await answer(1, { tasks: tasks(236, 64), next: 'b' })
      kept[0]!.give([task(230)])
      await settle()
      expect(feed.tasks).toHaveLength(128)
    })
  })
})

describe('rows', () => {
  it('leaves out what the state holds, a task reopened or turned into a parent, and takes the server’s count', async () => {
    await opened()
    const older = feed.rows(new Set(['T-300', 'T-298']), 100)
    expect(ids(older.rows).at(-1)).toBe('T-299')
    expect([older.rows.length, older.left, older.spare]).toEqual([62, 38, 0])
  })

  it('counts the held-back rows apart, oldest first', async () => {
    await opened()
    feed.ahead()
    await settle()
    await answer(1, { tasks: tasks(236, 64), next: null })
    const older = feed.rows(new Set(['T-236']), 500)
    expect(older.rows[0]!.id).toBe('T-173')
    expect([older.rows.length, older.left, older.spare]).toEqual([127, 0, 63])
  })
})

it('tells its listeners of each change', async () => {
  const listener = vi.fn()
  const off = feed.subscribe(listener)
  const before = feed.version()
  await opened()
  expect(listener).toHaveBeenCalled()
  expect(feed.version()).not.toBe(before)
  off()
  listener.mockClear()
  feed.depart([task(400)])
  expect(listener).not.toHaveBeenCalled()
})

it('asks nothing more once closed: the answer under way is of a project the page left', async () => {
  void feed.press(64, 'open')
  await settle()
  feed.closed = true
  await answer(0, { tasks: tasks(300, 3), next: 'a' })
  expect(asked).toHaveLength(1)
})
