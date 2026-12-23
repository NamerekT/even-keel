import { describe, expect, it, vi } from 'vitest'
import { StartedPackages, type KeptSets } from './started.js'

describe('StartedPackages', () => {
  it('keeps the latest set of a session and the servers that did not connect', () => {
    const started = new StartedPackages()
    started.record('s1', 'p', 'ABC-1', ['tasks'])
    expect(started.of('s1')).toEqual({ project: 'p', task: 'ABC-1', names: ['tasks'] })
    started.record('s1', 'p', 'ABC-1', ['tasks', 'mail'], ['mail'])
    expect(started.of('s1')).toEqual({ project: 'p', task: 'ABC-1', names: ['tasks', 'mail'], failed: ['mail'] })
    expect(started.of('s2')).toBeUndefined()
  })

  it('knows a chat by its own choice, a task by none', () => {
    const started = new StartedPackages()
    started.choose('chat-1', { mail: true })
    started.choose('chat-2', {})
    expect(started.ownOf('chat-1')).toEqual({ mail: true })
    expect(started.ownOf('chat-2')).toEqual({})
    expect(started.ownOf('ABC-1')).toBeUndefined()
  })

  it('goes on after a restart of the machine from what it saved', () => {
    let kept: KeptSets | undefined
    const started = new StartedPackages(undefined, (each) => (kept = JSON.parse(JSON.stringify(each)) as KeptSets))
    started.record('s1', 'p', 'chat-1', ['tasks', 'mail'], ['mail'])
    started.choose('chat-1', { mail: true })
    const again = new StartedPackages(kept)
    expect(again.of('s1')).toEqual(started.of('s1'))
    expect(again.ownOf('chat-1')).toEqual({ mail: true })
  })

  it('saves nothing for the same choice again: every message carries it', () => {
    const save = vi.fn()
    const started = new StartedPackages(undefined, save)
    started.choose('chat-1', { mail: true })
    started.choose('chat-1', { mail: true })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('forgets the sessions recorded longest ago past 500', () => {
    const started = new StartedPackages()
    for (let at = 0; at < 500; at++) started.record(`s${at}`, 'p', 'ABC-1', [])
    started.record('s0', 'p', 'ABC-1', [])
    started.record('new', 'p', 'ABC-1', [])
    expect(started.of('s0')).toBeDefined()
    expect(started.of('s1')).toBeUndefined()
    expect(started.of('new')).toBeDefined()
  })
})
