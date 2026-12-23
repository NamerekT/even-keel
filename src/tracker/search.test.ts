import { describe, expect, it, vi } from 'vitest'
import { TrackerLink } from './link.js'
import { toTask, type TrackerTask } from './model.js'
import { TrackerRateLimited } from './rate-limit.js'
import { searchTasks, type SearchDeps } from './search.js'
import { trackerOf, type SearchedTask, type TaskSource } from './source.js'

const raw = (id: string, title = 'Example', category: TrackerTask['status']['category'] = 'Won'): TrackerTask => ({
  id, title, status: { name: category === 'Won' ? 'Done' : 'Todo', category }, blockedBy: [], parent: null, subtasks: 0, milestone: null, priority: 'none', estimate: null, labels: [],
})

function linkOf(name: string, source: Partial<TaskSource>) {
  const full: TaskSource = { chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {}, ...source }
  return new TrackerLink({ name, connect: async () => trackerOf(full), timeoutMs: 1000 })
}

/** APP reads its own tracker (with search) and a feed APPX (without); OTHER is a second project on its own tracker. */
function fixture(over: { search?: TaskSource['search']; feedTasks?: TaskSource['tasks']; other?: TaskSource['search']; moved?: SearchDeps['moved'] } = {}) {
  const search = vi.fn(over.search ?? (async (_project: string, text: string) => [raw('APP-1', 'Fix login'), raw('APP-300', `Old ${text}`)]))
  const feedTasks = vi.fn(over.feedTasks ?? (async (ids: string[]) => ids.map((id) => raw(id))))
  const other = vi.fn(over.other ?? (async () => [raw('OTH-5', 'Login page')]))
  const links: Record<string, TrackerLink> = {
    app: linkOf('Own', { search }),
    'app-feed': linkOf('Feed', { tasks: feedTasks }),
    other: linkOf('Other', { search: other }),
  }
  const deps: SearchDeps = {
    projects: () => ['app', 'other'],
    readers: (project) => (project === 'app' ? ['app', 'app-feed'] : [project]),
    linkOf: (reader) => links[reader],
    prefixOf: (reader) => ({ app: 'APP', 'app-feed': 'APPX', other: 'OTH' })[reader]!,
    readerTasks: { get: (reader) => (reader === 'app' ? [toTask(raw('APP-1', 'Fix login', 'ToDo'))] : reader === 'app-feed' ? [toTask(raw('APPX-2'))] : []) },
    ...(over.moved !== undefined && { moved: over.moved }),
  }
  return { deps, search, feedTasks, other }
}

describe('the search bar\'s tasks beyond the page (BTN-2085)', () => {
  it('asks each tracker with search once per text and leaves out what the poll holds', async () => {
    const { deps, search, feedTasks, other } = fixture()
    const found = await searchTasks(deps, 'login', 'app')
    expect(search).toHaveBeenCalledOnce()
    expect(search).toHaveBeenCalledWith('app', 'login', 20, false, undefined)
    expect(found.tasks.map((task) => task.id)).toEqual(['APP-300'])
    expect(found.tasks[0]).toMatchObject({ project: 'app', title: 'Old login', status: { category: 'Won' } })
    // The feed has no search and the text is no id: it is not asked; the other project is out of scope.
    expect(feedTasks).not.toHaveBeenCalled()
    expect(other).not.toHaveBeenCalled()
  })

  it('asks every project when there is no scope', async () => {
    const { deps, search, other } = fixture()
    const found = await searchTasks(deps, 'login', null)
    expect(search).toHaveBeenCalledOnce()
    expect(other).toHaveBeenCalledOnce()
    expect(found.tasks.map((task) => `${task.project} ${task.id}`)).toEqual(['app APP-300', 'other OTH-5'])
  })

  it('asks a tracker without search only for an exact id, and not at all when the poll holds it', async () => {
    const { deps, feedTasks } = fixture()
    expect((await searchTasks(deps, 'appx-9', 'app')).tasks.map((task) => task.id)).toContain('APPX-9')
    expect(feedTasks).toHaveBeenCalledWith(['APPX-9'])
    feedTasks.mockClear()
    await searchTasks(deps, 'APPX-2', 'app')
    expect(feedTasks).not.toHaveBeenCalled()
  })

  it('does not ask the tracker for a task of its poll named by its id', async () => {
    const { deps, search } = fixture()
    await searchTasks(deps, 'APP-1', 'app')
    expect(search).not.toHaveBeenCalled()
  })

  it('asks nothing for a single letter, a bare number is enough', async () => {
    const { deps, search } = fixture()
    expect((await searchTasks(deps, 'l', 'app')).tasks).toEqual([])
    expect(search).not.toHaveBeenCalled()
    await searchTasks(deps, '7', 'app')
    expect(search).toHaveBeenCalledOnce()
  })

  it('a rate limit leaves the tracker\'s tasks out with a notice, the other trackers still answer', async () => {
    const until = new Date(Date.now() + 90_000)
    const { deps } = fixture({ search: async () => { throw new TrackerRateLimited('github: rate limited', until) } })
    const found = await searchTasks(deps, 'login', null)
    expect(found.tasks.map((task) => task.id)).toEqual(['OTH-5'])
    expect(found.notices).toEqual([expect.objectContaining({ code: 'search.rateLimited', params: { tracker: 'Own', minutes: 2 } })])
  })

  it('finds a task copied into another tracker by its old id, the copy winning over the old task', async () => {
    const moved = vi.fn(async () => [{ project: 'app', id: 'APP-300', title: 'Old task', status: { name: 'Done', category: 'Won' as const }, milestone: null, moved: { key: 'NEW-12', url: null } }])
    const { deps } = fixture({ moved })
    const found = await searchTasks(deps, 'APP-300', 'app')
    expect(moved).toHaveBeenCalledWith('APP-300', ['app'])
    expect(found.tasks).toEqual([expect.objectContaining({ id: 'APP-300', moved: { key: 'NEW-12', url: null } })])
  })
})

describe('the search by descriptions (BTN-2096)', () => {
  const described = (id: string, title: string, description: string | null): SearchedTask => ({ ...raw(id, title), description })

  it('asks the trackers for descriptions and gives a task found by its description alone its snippet', async () => {
    const search = vi.fn(async () => [described('APP-7', 'Session panel', 'The panel breaks on login when the chain is long'), described('APP-8', 'Login page', 'Nothing here')])
    const { deps } = fixture({ search })
    const found = await searchTasks(deps, 'login', 'app', true)
    expect(search).toHaveBeenCalledWith('app', 'login', 20, true, undefined)
    expect(found.tasks).toEqual([
      expect.objectContaining({ id: 'APP-7', snippet: 'The panel breaks on login when the chain is long' }),
      expect.not.objectContaining({ snippet: expect.anything() }),
    ])
    expect(found.tasks[1]).toMatchObject({ id: 'APP-8' })
  })

  it('gives back a task the poll holds when its description matched, not when its title did', async () => {
    const search = async () => [described('APP-1', 'Fix login', 'login twice'), described('APP-2', 'Spinner', 'login spinner')]
    const { deps } = fixture({ search })
    deps.readerTasks = { get: (reader) => (reader === 'app' ? [toTask(raw('APP-1', 'Fix login')), toTask(raw('APP-2', 'Spinner'))] : []) }
    const found = await searchTasks(deps, 'login', 'app', true)
    expect(found.tasks).toEqual([expect.objectContaining({ id: 'APP-2', snippet: 'login spinner' })])
  })

  it('a tracker that matches without the text gives a snippet of null', async () => {
    const { deps } = fixture({ search: async () => [described('APP-9', 'Spinner', null)] })
    expect((await searchTasks(deps, 'login', 'app', true)).tasks).toEqual([expect.objectContaining({ id: 'APP-9', snippet: null })])
  })

  it('a feed without search says it finds titles only, named as a feed; the project\'s own tracker searches', async () => {
    const { deps } = fixture()
    deps.feedOf = (reader) => (reader === 'app-feed' ? 'APP/APPX' : undefined)
    const found = await searchTasks(deps, 'login', 'app', true)
    expect(found.notices).toEqual([{ code: 'search.titleOnly', params: { tracker: 'Feed', feed: 'APP/APPX' } }])
    expect(found.tasks.map((task) => task.id)).toEqual(['APP-300'])
    expect((await searchTasks(deps, 'login', 'app')).notices).toEqual([])
  })

  it('a project\'s own tracker without search says so by its name, its feed with search finds by descriptions', async () => {
    const feedSearch = vi.fn(async () => [described('APPX-4', 'Spinner', 'login spinner')])
    const links: Record<string, TrackerLink> = { app: linkOf('Own', {}), 'app-feed': linkOf('Feed', { search: feedSearch }) }
    const { deps } = fixture()
    deps.linkOf = (reader) => links[reader]
    deps.feedOf = (reader) => (reader === 'app-feed' ? 'APP/APPX' : undefined)
    const found = await searchTasks(deps, 'login', 'app', true)
    expect(feedSearch).toHaveBeenCalledWith('app-feed', 'login', 20, true, undefined)
    expect(found.notices).toEqual([{ code: 'search.titleOnly', params: { tracker: 'Own' } }])
    expect(found.tasks).toEqual([expect.objectContaining({ id: 'APPX-4', snippet: 'login spinner' })])
  })
})

describe('a search among some tasks, as the backlog asks (BTN-2348)', () => {
  const described = (id: string): SearchedTask => ({ ...raw(id, 'Spinner'), description: 'login spinner' })

  it('tells each tracker its own keys and keeps only those of what it gives', async () => {
    const search = vi.fn(async () => [described('APP-7'), described('APP-8')])
    const { deps, other } = fixture({ search })
    const found = await searchTasks(deps, 'login', 'app', true, ['APP-8', 'APP-9', 'OTH-5'])
    expect(search).toHaveBeenCalledWith('app', 'login', 20, true, ['APP-8', 'APP-9'])
    expect(found.tasks.map((task) => task.id)).toEqual(['APP-8'])
    expect(other).not.toHaveBeenCalled()
  })

  it('does not ask a tracker none of the keys belong to, and gives no notice for it', async () => {
    const { deps, search, feedTasks } = fixture()
    const found = await searchTasks(deps, 'login', 'app', true, ['OTH-5'])
    expect(found).toEqual({ tasks: [], notices: [] })
    expect(search).not.toHaveBeenCalled()
    expect(feedTasks).not.toHaveBeenCalled()
  })

  it('a bare number of a held task still searches the descriptions, its full key does not', async () => {
    const search = vi.fn(async () => [described('APP-7')])
    const { deps } = fixture({ search })
    expect((await searchTasks(deps, '1', 'app', true, ['APP-1', 'APP-7'])).tasks.map((task) => task.id)).toEqual(['APP-7'])
    search.mockClear()
    await searchTasks(deps, 'APP-1', 'app', true, ['APP-1', 'APP-7'])
    expect(search).not.toHaveBeenCalled()
  })

  it('leaves out a copy that is not among them', async () => {
    const moved = vi.fn(async () => [{ project: 'app', id: 'APP-300', title: 'Old task', status: { name: 'Done', category: 'Won' as const }, milestone: null }])
    const { deps } = fixture({ moved })
    expect((await searchTasks(deps, 'login', 'app', true, ['APP-9'])).tasks).toEqual([])
  })
})
