import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoundTask, TaskSearch } from '../../../src/tracker/search.js'
import { needlesOf, rankOf, type Hit } from './match.js'
import type { EvenKeelState } from '../../../src/state.js'
import { describable, RemoteSearch, remoteHit, remoteText, withRemote, type RemoteAnswer } from './remote.js'

const found = (id: string, extra: Partial<FoundTask> = {}): FoundTask => ({
  project: 'p-abc',
  id,
  title: `Task ${id}`,
  status: { name: 'Done', category: 'Won' },
  milestone: null,
  ...extra,
})

function deferred() {
  let resolve!: (value: TaskSearch) => void
  const promise = new Promise<TaskSearch>((done) => (resolve = done))
  return { promise, resolve }
}

describe('remoteText', () => {
  it('turns a key typed in the Russian layout into Latin', () => {
    expect(remoteText('ИЕТ-300')).toBe('BTN-300')
  })

  it('asks nothing for one letter, but a bare number is enough', () => {
    expect(remoteText('a')).toBeNull()
    expect(remoteText('7')).toBe('7')
    expect(remoteText('#7')).toBe('#7')
  })

  it('keeps ordinary words as typed', () => {
    expect(remoteText(' сервер ')).toBe('сервер')
    expect(remoteText('BTN-300')).toBe('BTN-300')
  })
})

describe('RemoteSearch', () => {
  let answers: RemoteAnswer[]
  const last = () => answers.at(-1)!

  beforeEach(() => {
    vi.useFakeTimers()
    answers = []
  })
  afterEach(() => vi.useRealTimers())

  it('asks once after the pause in typing, with the last text', async () => {
    const ask = vi.fn(() => Promise.resolve<TaskSearch>({ tasks: [found('ABC-1')], notices: [] }))
    const search = new RemoteSearch(ask, (answer) => answers.push(answer))
    search.query('se', null)
    search.query('ser', null)
    search.query('serv', 'p-abc')
    expect(last()).toMatchObject({ text: 'serv', waiting: true })
    await vi.advanceTimersByTimeAsync(300)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]).toEqual(['serv', 'p-abc', false, expect.any(AbortSignal)])
    expect(last()).toMatchObject({ text: 'serv', waiting: false, tasks: [found('ABC-1')] })
  })

  it('asks with the descriptions switch as it stands (BTN-2096)', async () => {
    const ask = vi.fn(() => Promise.resolve<TaskSearch>({ tasks: [], notices: [] }))
    const search = new RemoteSearch(ask, (answer) => answers.push(answer))
    search.query('serv', null, true)
    await vi.advanceTimersByTimeAsync(300)
    expect(ask.mock.calls[0]).toEqual(['serv', null, true, expect.any(AbortSignal)])
  })

  it('drops an answer to an older text that comes after a newer one is asked', async () => {
    const old = deferred()
    const fresh = deferred()
    const ask = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const search = new RemoteSearch(ask, (answer) => answers.push(answer))
    search.query('old', null)
    await vi.advanceTimersByTimeAsync(300)
    const oldSignal = ask.mock.calls[0]![3] as AbortSignal
    search.query('new', null)
    expect(oldSignal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(300)
    fresh.resolve({ tasks: [found('ABC-2')], notices: [] })
    await vi.advanceTimersByTimeAsync(0)
    old.resolve({ tasks: [found('ABC-1')], notices: [] })
    await vi.advanceTimersByTimeAsync(0)
    expect(last()).toMatchObject({ text: 'new', waiting: false, tasks: [found('ABC-2')] })
    expect(answers.some((answer) => answer.tasks.some((task) => task.id === 'ABC-1'))).toBe(false)
  })

  it('keeps the last tasks on screen while the next text is awaited', async () => {
    const ask = vi.fn(() => Promise.resolve<TaskSearch>({ tasks: [found('ABC-1')], notices: [] }))
    const search = new RemoteSearch(ask, (answer) => answers.push(answer))
    search.query('ta', null)
    await vi.advanceTimersByTimeAsync(300)
    search.query('tas', null)
    expect(last()).toMatchObject({ text: 'tas', waiting: true, tasks: [found('ABC-1')] })
  })

  it('clears the answer and asks nothing for null text', async () => {
    const ask = vi.fn(() => Promise.resolve<TaskSearch>({ tasks: [found('ABC-1')], notices: [] }))
    const search = new RemoteSearch(ask, (answer) => answers.push(answer))
    search.query('ta', null)
    search.query(null, null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(ask).not.toHaveBeenCalled()
    expect(last()).toEqual({ text: '', waiting: false, tasks: [], notices: [] })
  })

  it('stops waiting with nothing when the request fails', async () => {
    const search = new RemoteSearch(() => Promise.reject(new Error('503')), (answer) => answers.push(answer))
    search.query('ta', null)
    await vi.advanceTimersByTimeAsync(300)
    expect(last()).toMatchObject({ text: 'ta', waiting: false, tasks: [] })
  })
})

describe('describable (BTN-2096)', () => {
  const view = (projects: string[], searches?: boolean) => ({ projects, ...(searches !== undefined && { searches }) }) as EvenKeelState['trackers'][number]
  const state = (trackers: EvenKeelState['trackers']) =>
    ({ trackers, config: { feeds: { 'p-abc': [{ id: 'feed-abc-gh' }] } } }) as unknown as Pick<EvenKeelState, 'trackers' | 'config'>

  it('holds where the project’s own tracker or one of its feeds searches descriptions', () => {
    expect(describable(state([view(['p-abc'], true), view(['feed-abc-gh'])]), 'p-abc')).toBe(true)
    expect(describable(state([view(['p-abc']), view(['feed-abc-gh'], true)]), 'p-abc')).toBe(true)
    expect(describable(state([view(['p-abc']), view(['feed-abc-gh'])]), 'p-abc')).toBe(false)
  })

  it('looks at another project’s trackers only without a project in scope', () => {
    const trackers = [view(['p-abc']), view(['p-xyz'], true)]
    expect(describable(state(trackers), 'p-abc')).toBe(false)
    expect(describable(state(trackers), null)).toBe(true)
  })
})

describe('withRemote', () => {
  const held: Hit = { ...remoteHit(found('ABC-5', { status: { name: 'Todo', category: 'ToDo' } })), facts: [] }

  it('adds what the page does not hold after its hits', () => {
    const hits = withRemote([held], [found('ABC-1')])
    expect(hits.map((hit) => hit.key)).toEqual(['ABC-5', 'ABC-1'])
    expect(hits[1]).toMatchObject({ closed: true, facts: ['Done'] })
  })

  it('puts a copied task found by its old key onto the held one as an alias', () => {
    const copied = found('ABC-12', { moved: { key: 'ABC-5', url: null } })
    const hits = withRemote([held], [copied])
    expect(hits).toHaveLength(1)
    expect(hits[0]!.aliases).toEqual(['ABC-12'])
  })

  it('adds the piece of the description to a task the page holds instead of a second row (BTN-2096)', () => {
    const hits = withRemote([held], [found('ABC-5', { snippet: '…the login form hangs…' }), found('ABC-6', { snippet: null })])
    expect(hits.map((hit) => [hit.key, hit.snippet])).toEqual([
      ['ABC-5', '…the login form hangs…'],
      ['ABC-6', null],
    ])
    expect(held.snippet).toBeUndefined()
  })

  it('shows a copied task under its new key and ranks it by the old one as a key', () => {
    const [hit] = withRemote([], [found('ABC-12', { moved: { key: 'ABCGH-112', url: null } })])
    expect(hit).toMatchObject({ key: 'ABCGH-112', aliases: ['ABC-12'], href: '/p/p-abc?task=ABCGH-112' })
    const byKey = rankOf({ ...hit!, aliases: undefined }, needlesOf('ABCGH-112'))
    expect(rankOf(hit!, needlesOf('abc-12'))).toBe(byKey)
  })
})
