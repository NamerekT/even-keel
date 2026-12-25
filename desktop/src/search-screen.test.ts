import { describe, expect, it } from 'vitest'
import { searchScreenOf, waysScreenOf, type SearchDone } from './search-screen.js'
import type { HubSeen, SearchView } from './search.js'
import { textsOf } from './texts.js'

const texts = textsOf('en')
const { search, ways } = texts
const VIEW: SearchView = { looking: false, waiting: false, hubs: [], docker: null, dockerStart: null, machine: null, installed: false }
const seen = (address: string, over: Partial<HubSeen> = {}): HubSeen => ({ address, source: { kind: 'installed' }, state: 'answers', ...over })
const inDocker = (port: number, state: HubSeen['state'] = 'answers') => seen(`http://localhost:${port}`, { source: { kind: 'docker', name: `keel-${port}`, project: 'keel' }, state })
const screen = (view: Partial<SearchView>, done: Partial<SearchDone> = {}) => searchScreenOf({ ...VIEW, ...view }, { hub: null, pressed: null, failed: null, setup: true, ...done }, texts)
const ends = (lines: { end: unknown }[]) => lines.map(({ end }) => end)
const bad = (label: string) => ({ kind: 'mark', label, bad: true })

describe('with nothing found', () => {
  it('says that there is no Even Keel here only when every place was asked', () => {
    expect(screen({})).toMatchObject({ title: search.welcome, hint: search.none, strip: null })
    for (const view of [{ docker: 'stopped' }, { docker: 'denied' }, { looking: true }] as const) expect(screen(view).hint).toBe(search.noneSoFar)
  })

  it('offers no set-up where the app cannot do it, and a way back only from a hub', () => {
    expect(screen({}, { setup: false })).toMatchObject({ setup: null, cancel: null })
    expect(screen({}, { hub: 'https://hub.example.com' })).toMatchObject({ setup: search.setup, cancel: texts.cancel })
  })
})

describe('the hubs found', () => {
  it('names each without its scheme, with where it is from', () => {
    const { hubs, hint } = screen({ hubs: [inDocker(4757), seen('https://hub.example.com', { source: { kind: 'machine' } })] })
    expect(hint).toBeNull()
    expect(hubs).toEqual([
      { address: 'http://localhost:4757', name: 'localhost:4757', from: 'keel-4757', icon: 'box', tip: search.tip.docker, end: { kind: 'go' } },
      { address: 'https://hub.example.com', name: 'hub.example.com', from: search.source.machine, icon: 'server', tip: search.tip.machine, end: { kind: 'go' } },
    ])
  })

  it('folds the silent and the stopped ones together, and leaves them open when there is nothing else', () => {
    const off = [inDocker(4767, 'silent'), inDocker(4777, 'stopped')]
    const { hubs, quiet, folded } = screen({ hubs: [off[0]!, inDocker(4757), off[1]!] })
    expect(hubs).toHaveLength(1)
    expect(folded).toBe(search.folded(2))
    // Red says that something is wrong: a stopped one is not.
    expect(ends(quiet)).toEqual([bad(search.silent), { kind: 'mark', label: search.stopped, bad: false }])
    expect(quiet[1]!.tip).toEqual(search.stoppedTip)
    expect(screen({ hubs: off })).toMatchObject({ folded: null, quiet: [{}, {}] })
  })

  it('has a starting one among those that answer, with a calm mark, and leaves it there when it never answered', () => {
    const of = (state: HubSeen['state']) => screen({ hubs: [inDocker(4757, state), inDocker(4767), inDocker(4777, 'silent')] })
    expect(of('starting').hubs[0]).toMatchObject({ name: 'localhost:4757', tip: search.startingTip, end: { kind: 'mark', label: search.starting, bad: false } })
    expect(of('late').hubs[0]).toMatchObject({ name: 'localhost:4757', tip: search.tip.docker, end: bad(search.silent) })
    for (const state of ['starting', 'late', 'answers'] as const) expect(of(state)).toMatchObject({ hubs: [{}, {}], quiet: [{}], folded: search.folded(1) })
  })

  it('marks the hub the app is on, by the name its sign-in is kept under', () => {
    const { hubs } = screen({ hubs: [seen('http://127.0.0.1:4747'), inDocker(4757)] }, { hub: 'http://localhost:4747' })
    expect(hubs.map(({ address }) => address)).toEqual(['http://localhost:4747', 'http://localhost:4757'])
    expect(ends(hubs)).toEqual([{ kind: 'mark', label: search.current, bad: false }, { kind: 'go' }])
    expect(ends(screen({ hubs: [seen('http://127.0.0.1:4747', { state: 'silent' })] }, { hub: 'http://localhost:4747' }).quiet)).toEqual([bad(search.silent)])
  })

  it('shows the wait on the line pressed and on one not answered yet', () => {
    const hubs = [inDocker(4757), seen('https://hub.example.com', { state: 'asked' }), inDocker(4767, 'stopped')]
    expect(ends(screen({ hubs }, { pressed: 'http://localhost:4757' }).hubs)).toEqual([{ kind: 'wait' }, { kind: 'wait' }])
    expect(ends(screen({ hubs }, { pressed: 'http://localhost:4767' }).quiet)).toEqual([{ kind: 'wait' }])
  })
})

describe('a line that did not open', () => {
  const address = 'http://localhost:4757'
  const failed = (why: NonNullable<SearchDone['failed']>['why'], view: Partial<SearchView> = {}) => {
    const { hubs, quiet, strip } = screen({ hubs: [inDocker(4757, why === null ? 'answers' : 'stopped')], ...view }, { failed: { address, why } })
    return { end: [...hubs, ...quiet][0]!.end, strip }
  }

  it('is marked in its place, and the reason of a start stands under the list', () => {
    expect(failed(null)).toEqual({ end: bad(search.silent), strip: null })
    expect(failed({ why: 'port' })).toMatchObject({ end: bad(search.notStarted), strip: { text: search.startFailure.port, bad: true, button: null } })
    expect(failed({ why: 'start', told: 'no such image' }).strip?.text).toContain('no such image')
    // It runs: only its page is not there.
    expect(failed({ why: 'page' })).toMatchObject({ end: bad(search.silent), strip: { text: search.startFailure.page } })
  })

  it('leaves the word to Docker itself when it is not running, with the button', () => {
    expect(failed({ why: 'docker' }, { docker: 'stopped' })).toMatchObject({ end: bad(search.notStarted), strip: { text: search.docker.stopped, button: search.docker.start } })
  })
})

it('has a button for a stopped Docker alone, and says how its start goes', () => {
  const strip = (view: Partial<SearchView>) => screen(view).strip
  expect(strip({ docker: 'denied' })).toMatchObject({ text: search.docker.denied, button: null })
  expect(strip({ docker: 'stopped' })).toMatchObject({ text: search.docker.stopped, button: search.docker.start, waits: false })
  expect(strip({ docker: 'stopped', dockerStart: 'now' })).toMatchObject({ button: search.docker.starting, waits: true })
  expect(strip({ docker: 'stopped', dockerStart: 'failed' })).toMatchObject({ text: search.docker.failed, bad: true, button: search.docker.start })
})

describe('where a new one is set up', () => {
  const of = (view: Partial<SearchView>) => waysScreenOf({ ...VIEW, ...view }, texts)

  it('closes this computer to a machine of another hub, and names that hub', () => {
    expect(of({}).here).toMatchObject({ on: true, note: null })
    expect(of({ machine: 'hub.example.com' }).here).toMatchObject({ on: false, note: ways.machine('hub.example.com') })
    expect(of({ installed: true }).here).toMatchObject({ on: true, note: ways.installed })
  })

  it('says what is wrong with Docker and can be pressed all the same', () => {
    expect(of({}).docker).toMatchObject({ on: true, note: null })
    for (const docker of ['stopped', 'denied'] as const) expect(of({ docker }).docker).toMatchObject({ on: true, note: ways.trouble[docker] })
  })
})
