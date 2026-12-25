import { expect, it } from 'vitest'
import { foundScreenOf } from './search-screen.js'
import type { HubSeen, SearchView } from './search.js'
import { textsOf } from './texts.js'

const texts = textsOf('en')
const { found } = texts
const seen = (address: string, over: Partial<HubSeen> = {}): HubSeen => ({ address, source: { kind: 'installed' }, silent: false, ...over })
const screen = (view: Partial<SearchView>, hub: string | null = null) => foundScreenOf({ looking: false, hubs: [], docker: null, ...view }, hub, texts)

it('is not there with nothing found, and says what goes on or could not be looked at', () => {
  expect(screen({})).toBeNull()
  expect(screen({ looking: true })).toMatchObject({ hubs: [], note: found.looking })
  expect(screen({ docker: 'stopped' })).toMatchObject({ hubs: [], note: found.docker.stopped })
  expect(screen({ looking: true, docker: 'denied' })?.note).toBe(found.looking)
})

it('names where each hub is from and marks one that does not answer', () => {
  const hubs = [seen('http://localhost:4757', { source: { kind: 'docker', name: 'one' } }), seen('https://hub.example.com', { source: { kind: 'machine' }, silent: true })]
  expect(screen({ hubs })?.hubs).toEqual([
    { address: 'http://localhost:4757', source: found.inDocker('one'), mark: null, silent: false },
    { address: 'https://hub.example.com', source: found.source.machine, mark: found.silent, silent: true },
  ])
})

it('marks the hub the app is on, by the name its sign-in is kept under', () => {
  const hubs = [seen('http://127.0.0.1:4747'), seen('http://localhost:4757')]
  expect(screen({ hubs }, 'http://localhost:4747')?.hubs.map(({ address, mark }) => [address, mark])).toEqual([['http://localhost:4747', found.current], ['http://localhost:4757', null]])
  expect(screen({ hubs: [seen('http://127.0.0.1:4747', { silent: true })] }, 'http://localhost:4747')?.hubs[0]?.mark).toBe(found.silent)
})
