import { expect, it } from 'vitest'
import type { LaunchEntry } from '../chain/model.js'
import { readersOf } from '../config.js'
import { placesOf, type PlacesDeps } from './places.js'

const launch = (project: string, task: string, sessionId: string): LaunchEntry => ({ at: '2026-12-20T10:00:00.000Z', project, task, sessionId })

/** Project `a` and `b` share the key ABC; `c` reads its own XYZ and a feed of the key GHX. */
const config = {
  projects: { a: 'D:/a', b: 'D:/b', c: 'D:/c' },
  keys: { a: 'ABC', b: 'ABC', c: 'XYZ' },
  trackers: { a: 'builtin', b: 'builtin', c: 'builtin' },
  trackerProjects: {},
  feeds: { c: [{ id: 'feed-1', key: 'GHX', tracker: 'builtin' }] },
} as unknown as Parameters<typeof readersOf>[0]

const deps = (over: Partial<PlacesDeps> = {}): PlacesDeps => ({
  readers: () => readersOf(config),
  configuredProject: () => undefined,
  nowOf: async () => null,
  launches: () => [],
  nameOf: () => undefined,
  chats: { projectOf: () => undefined, projectOfChat: async () => undefined },
  secrets: () => [],
  consents: () => [],
  ...over,
})

it("finds a task's projects by its key: both of a shared one, the owner of a feed's (BTN-2299)", async () => {
  const places = placesOf(deps({ configuredProject: (task) => (task.startsWith('ABC-') ? 'a' : undefined) }))
  expect(await places.task('ABC-1')).toEqual(['a', 'b'])
  expect(await places.task('XYZ-1')).toEqual(['c'])
  expect(await places.task('GHX-1')).toEqual(['c'])
  // No project has the key, or it is no task at all: only an owner passes.
  expect(await places.task('QQQ-1')).toEqual([])
  expect(await places.task('../ABC-1')).toEqual([])
})

it('finds a moved task by the key it had, once no project has that key', async () => {
  const places = placesOf(deps({ nowOf: async (task) => (task === 'OLD-7' ? 'XYZ-9' : null) }))
  expect(await places.task('OLD-7')).toEqual(['c'])
  expect(await places.task('OLD-8')).toEqual([])
})

it("finds a session by the launch log, else by its chat, whose name the monitor knows", async () => {
  const named: (string | undefined)[] = []
  const places = placesOf(
    deps({
      launches: () => [launch('a', 'ABC-1', 's1')],
      nameOf: (id) => (id === 's2' ? 'XYZ-CHAT-1' : id === 's3' ? 'XYZ-3' : undefined),
      chats: { projectOf: (id, name) => (named.push(name), id === 's2' ? 'c' : undefined), projectOfChat: async (id) => (id === 'c1' ? 'c' : undefined) },
    }),
  )
  expect(await places.session('s1')).toEqual(['a'])
  expect(await places.session('s2')).toEqual(['c'])
  expect(await places.session('s3')).toEqual([])
  expect(await places.chat('c1')).toEqual(['c'])
  expect(await places.chat('c2')).toEqual([])
  expect(named).toHaveLength(2)
})

it('finds a card by its id among those that wait', async () => {
  const places = placesOf(deps({ secrets: () => [{ id: 'q1', project: 'a' }], consents: () => [{ id: 'w1', project: 'b' }] }))
  expect([await places.secret('q1'), await places.consent('w1')]).toEqual([['a'], ['b']])
  // A card of the other kind, or one answered already.
  expect([await places.secret('w1'), await places.consent('q1')]).toEqual([[], []])
})
