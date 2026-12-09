import { describe, expect, it } from 'vitest'
import { changedPackages, packagesChange, StartedPackages, type ChangedDeps } from './started.js'

function depsOf(current: string[], pinned: string[] = [], run?: { project: string; task: string }): ChangedDeps {
  return { started: new StartedPackages(), runOf: () => run, current: () => current, pinned: () => pinned }
}

describe('packagesChange', () => {
  it('names what was turned on and off, sorted', () => {
    expect(packagesChange(['tasks', 'logbook'], ['tasks', 'mail', 'drafts'])).toEqual({ added: ['drafts', 'mail'], removed: ['logbook'] })
  })

  it('is no change for the same names in another order', () => {
    expect(packagesChange(['a', 'b'], ['b', 'a'])).toBeUndefined()
  })
})

describe('changedPackages', () => {
  it('compares the set the session started with to the current one', () => {
    const deps = depsOf(['tasks', 'mail'])
    deps.started.record('s1', 'p', 'ABC-1', ['tasks'])
    expect(changedPackages(deps, 's1')).toEqual({ added: ['mail'], removed: [] })
  })

  it('takes the latest record of a session: a resume with the current set ends the change', () => {
    const deps = depsOf(['tasks', 'mail'])
    deps.started.record('s1', 'p', 'ABC-1', ['tasks'])
    deps.started.record('s1', 'p', 'ABC-1', ['tasks', 'mail'])
    expect(changedPackages(deps, 's1')).toBeUndefined()
  })

  it('falls back on the pin of the task the journal names, after a restart', () => {
    const deps = depsOf(['tasks'], ['tasks', 'mail'], { project: 'p', task: 'ABC-1' })
    expect(changedPackages(deps, 's1')).toEqual({ added: [], removed: ['mail'] })
  })

  it('knows nothing of a session neither the record nor the journal names', () => {
    expect(changedPackages(depsOf(['tasks']), 's1')).toBeUndefined()
  })
})

describe('changedPackages of a project chat (BTN-2044)', () => {
  it('takes the current set with the chat\'s own choice', () => {
    const asked: unknown[] = []
    const deps: ChangedDeps = { ...depsOf([]), current: (project, task, own) => (asked.push([project, task, own]), ['tasks', 'mail']) }
    deps.started.record('s1', 'p', 'chat-1', ['tasks'], { mail: true })
    expect(changedPackages(deps, 's1')).toEqual({ added: ['mail'], removed: [] })
    expect(asked).toEqual([['p', 'chat-1', { mail: true }]])
  })
})
