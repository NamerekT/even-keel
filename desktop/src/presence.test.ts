import { beforeEach, describe, expect, it } from 'vitest'
import type { AppPresence } from '../../src/browser/app-call.js'
import { Presence } from './presence.js'

const MIN = 60_000

describe('Presence', () => {
  let now: number
  let idle: number
  let front: boolean
  let said: AppPresence[]
  let presence: Presence
  const last = () => said.at(-1)
  const wait = (ms: number) => {
    now += ms
    presence.look()
  }

  beforeEach(() => {
    ;[now, idle, front, said] = [0, 0, true, []]
    presence = new Presence({ idleMs: () => idle, front: () => front, say: (each) => said.push(each), now: () => now })
  })

  it('tells the open chats of every page once each', () => {
    presence.chats('one', ['p/ABC-1'])
    presence.chats('two', ['p/ABC-1', 'p/chat'])
    expect(last()).toEqual({ locked: false, front: true, idleMs: 0, chats: ['p/ABC-1', 'p/chat'] })
    presence.chats('two', null)
    expect(last()!.chats).toEqual(['p/ABC-1'])
  })

  it('says nothing twice', () => {
    presence.look()
    presence.look()
    presence.chats('one', [])
    expect(said).toHaveLength(1)
  })

  it('tells at once that another window is in front, and that the computer is locked', () => {
    presence.look()
    front = false
    presence.look()
    presence.lock(true)
    expect(said.map((each) => [each.front, each.locked])).toEqual([[true, false], [false, false], [false, true]])
  })

  it('tells when the person has been away long enough, and when they are back', () => {
    presence.look()
    idle = 15_000
    wait(15_000)
    expect(said).toHaveLength(1)
    idle = 2 * MIN
    wait(2 * MIN - 15_000)
    expect(last()!.idleMs).toBe(2 * MIN)
    idle = 0
    wait(15_000)
    expect(last()!.idleMs).toBe(0)
    expect(said).toHaveLength(3)
  })

  it('tells now and then of a person who goes on working: of two computers the later one is theirs', () => {
    presence.look()
    wait(30_000)
    expect(said).toHaveLength(1)
    wait(40_000)
    expect(said).toHaveLength(2)
    idle = 10 * MIN
    wait(10 * MIN)
    wait(10 * MIN)
    expect(said).toHaveLength(3)
  })

  it('tells all of it again to a hub that has just come', () => {
    presence.look()
    presence.again()
    expect(said).toHaveLength(2)
  })
})
