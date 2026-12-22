import { describe, expect, it } from 'vitest'
import type { MachineContext } from './machine-context.js'
import { liveCallers } from './machine-packages.js'

const callers = (agentsRead: boolean, sessions: object[]) => liveCallers({ agentsRead, sessions } as unknown as MachineContext)

describe('liveCallers (BTN-2207)', () => {
  it('knows nobody before the sessions are read: no tab may close on that', () => {
    expect(callers(false, [])).toBeUndefined()
    expect(callers(true, [])).toEqual(new Set())
  })

  it('names the tasks and chats whose sessions still live', () => {
    const chat = '00000000-0000-4000-8000-000000000001'
    const sessions = [
      { task: 'ABC-1', lamp: 'working' },
      { task: 'ABC-2', lamp: 'finished' },
      { task: 'ABC-3', lamp: 'error', ended: true },
      { task: 'ABC-4', lamp: 'error' },
      { task: chat, lamp: 'waiting' },
    ]
    expect(callers(true, sessions)).toEqual(new Set(['ABC-1', 'ABC-4', chat]))
  })
})
