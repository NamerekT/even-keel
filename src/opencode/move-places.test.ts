import { describe, expect, it } from 'vitest'
import { openCodeMovePlaces, type MovePlaceSource } from './move-places.js'
import type { OpenCodeMoveView } from './upgrade.js'

const READY: OpenCodeMoveView = { version: '1.18.8', commands: ['npm uninstall -g opencode-ai'], state: 'ready', output: '' }
const hub = (move?: OpenCodeMoveView, version: string | null = move?.version ?? null): MovePlaceSource => ({ name: 'Hub', online: true, panel: { openCodeMove: move, clis: { opencode: version } } })
const machine = (id: string, rest: Partial<MovePlaceSource>): MovePlaceSource => ({ machine: id, name: `Machine ${id}`, online: true, ...rest })

describe('the places that still have OpenCode 1', () => {
  it('lists the hub and the machines that have 1.x, the hub first', () => {
    const places = openCodeMovePlaces([hub(READY), machine('a', { panel: { openCodeMove: READY } })])
    expect(places.map((place) => [place.machine, place.name, place.state])).toEqual([[undefined, 'Hub', 'ready'], ['a', 'Machine a', 'ready']])
  })

  it('lists a machine when only it has 1.x', () => {
    const places = openCodeMovePlaces([hub(undefined, '2.0.1'), machine('a', { panel: { openCodeMove: READY } })])
    expect(places.map((place) => place.machine)).toEqual(['a'])
  })

  it('is empty with 2.x everywhere and without OpenCode', () => {
    expect(openCodeMovePlaces([hub(undefined, '2.0.1'), machine('a', { panel: { clis: { opencode: null } }, about: { agents: {} } })])).toEqual([])
    expect(openCodeMovePlaces([hub()])).toEqual([])
  })

  it('asks to update a machine whose build cannot move', () => {
    const [place] = openCodeMovePlaces([machine('a', { panel: { clis: { opencode: '1.18.8' } } })])
    expect(place).toMatchObject({ blocker: 'oldBuild', version: '1.18.8', commands: [] })
  })

  it('keeps a machine that is off the link, by what it last told', () => {
    const places = openCodeMovePlaces([
      machine('a', { online: false, about: { agents: { opencode: '1.18.8' } } }),
      machine('b', { online: false, about: { agents: { opencode: '2.0.1' }, openCode1: '1.17.0' } }),
      machine('c', { online: false, about: { agents: { opencode: '2.0.1' } } }),
    ])
    expect(places.map((place) => [place.machine, place.online, place.version])).toEqual([['a', false, '1.18.8'], ['b', false, '1.17.0']])
  })

  it('keeps the outcome of a finished move with its error', () => {
    const failed: OpenCodeMoveView = { ...READY, state: 'failed', output: 'npm ERR', error: { code: 'openCodeMove.removeFailed', params: {} } }
    expect(openCodeMovePlaces([hub(failed)])[0]).toMatchObject({ state: 'failed', output: 'npm ERR', error: { code: 'openCodeMove.removeFailed' } })
  })
})
