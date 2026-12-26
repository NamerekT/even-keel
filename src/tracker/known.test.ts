import { describe, expect, it, vi } from 'vitest'
import { notice } from '../notice/notice.js'
import { knownTasks, knownTitles, type KnownDeps } from './known.js'
import { TrackerLink } from './link.js'
import { toTask, type TrackerTask } from './model.js'
import { trackerOf, type TaskSource } from './source.js'

const raw = (id: string): TrackerTask => ({
  id, title: 'Example', status: { name: 'Done', category: 'Won' }, blockedBy: [], parent: null, subtasks: 0, milestone: null, priority: 'none', estimate: null, labels: [],
})

function linkOf(name: string, tasks: TaskSource['tasks']) {
  const source: TaskSource = { chainTasks: async () => ({ tasks: [], statuses: [] }), tasks, close: async () => {} }
  return new TrackerLink({ name, connect: async () => trackerOf(source), timeoutMs: 1000 })
}

/** Two projects: APP on a tracker of its own with APP-1 in its poll, EXT on another with its tasks only in the tracker. */
function fixture(external: TaskSource['tasks'], off?: string) {
  const own = vi.fn(async (ids: string[]) => ids.filter((id) => id === 'APP-7').map(raw))
  const links = { own: linkOf('own', own), ext: linkOf('ext', external) }
  const deps: KnownDeps = {
    configuredProject: (task) => (task.startsWith('APP-') ? 'app' : task.startsWith('EXT-') ? 'ext' : undefined),
    readerFor: (project) => (project === 'app' ? 'own' : 'ext'),
    linkFor: (project) => (project === 'app' ? links.own : links.ext),
    readerTasks: { get: (reader) => (reader === 'own' ? [toTask(raw('APP-1'))] : []), set: () => {}, setTasks: () => {} },
    disabled: (reader) => (reader === off ? notice('profiles.disabled', { profile: reader, id: reader }) : undefined),
  }
  return { deps, own }
}

describe('which keys of a chat name a task (BTN-2027)', () => {
  it('asks each tracker once for all of its keys, and never for a key its poll already holds', async () => {
    const external = vi.fn(async (ids: string[]) => ids.filter((id) => id !== 'EXT-404').map(raw))
    const { deps, own } = fixture(external)
    const keys = ['EXT-1', 'APP-1', 'EXT-2', 'EXT-404', 'APP-7', 'EXT-3', 'EXT-1', 'APP-9']
    expect(await knownTasks(deps, keys)).toEqual(['EXT-1', 'APP-1', 'EXT-2', 'APP-7', 'EXT-3'])
    expect(external).toHaveBeenCalledOnce()
    expect(external).toHaveBeenCalledWith(['EXT-1', 'EXT-2', 'EXT-404', 'EXT-3'])
    expect(own).toHaveBeenCalledOnce()
    expect(own).toHaveBeenCalledWith(['APP-7', 'APP-9'])
  })

  it('gives the titles too, from the poll and the tracker, none of a former name (BTN-2523)', async () => {
    const { deps } = fixture(async (ids) => ids.map((id) => ({ ...raw(id), title: `Title of ${id}` })))
    const titles = await knownTitles({ ...deps, nowOf: async (task) => (task === 'OLD-42' ? 'EXT-1' : null) }, ['APP-1', 'EXT-2', 'OLD-42', 'ZZZ-1'])
    expect([...titles]).toEqual(expect.arrayContaining([['APP-1', 'Example'], ['EXT-2', 'Title of EXT-2'], ['OLD-42', null]]))
    expect(titles.size).toBe(3)
  })

  it('knows the name a task had in a tracker its project left, with no call (BTN-1294)', async () => {
    const external = vi.fn(async () => [])
    const { deps } = fixture(external)
    expect(await knownTasks({ ...deps, nowOf: async (task) => (task === 'OLD-42' ? 'EXT-1' : null) }, ['OLD-42', 'OLD-7'])).toEqual(['OLD-42'])
    expect(external).not.toHaveBeenCalled()
  })

  it('leaves out a key of no project and anything that is no key, with no call at all', async () => {
    const external = vi.fn(async () => [])
    const { deps, own } = fixture(external)
    expect(await knownTasks(deps, ['ZZZ-1', 'not a key', ''])).toEqual([])
    expect(external).not.toHaveBeenCalled()
    expect(own).not.toHaveBeenCalled()
  })

  it('takes an answer only for the keys asked', async () => {
    const { deps } = fixture(async () => [raw('EXT-1'), raw('EXT-99')])
    expect(await knownTasks(deps, ['EXT-1'])).toEqual(['EXT-1'])
  })

  it('answers none of the keys of a tracker that fails or is turned off, and the others still', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = fixture(async () => {
      throw new Error('HTTP 502')
    })
    expect(await knownTasks(failing.deps, ['EXT-1', 'APP-7'])).toEqual(['APP-7'])
    expect(warned).toHaveBeenCalledWith('known tasks: ext did not answer for 1 keys: HTTP 502')
    warned.mockRestore()
    const external = vi.fn(async (ids: string[]) => ids.map(raw))
    const off = fixture(external, 'ext')
    expect(await knownTasks(off.deps, ['EXT-1', 'APP-1'])).toEqual(['APP-1'])
    expect(external).not.toHaveBeenCalled()
  })
})
