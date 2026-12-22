import { describe, expect, it } from 'vitest'
import type { MachineContext } from './machine-context.js'
import { keelUrls, liveCallers } from './machine-packages.js'

const callers = (agentsRead: boolean, sessions: object[]) => liveCallers({ agentsRead, sessions } as unknown as MachineContext)

describe('keelUrls (BTN-2209)', () => {
  it('names the page by its hosts, behind a proxy and on its own ports, once each', () => {
    expect(keelUrls({ allowedHosts: ['keel.example.com'], machinesAddress: null }, [4747, 4747, 4748])).toEqual([
      'https://keel.example.com',
      'http://keel.example.com',
      'http://keel.example.com:4747',
      'http://keel.example.com:4748',
    ])
  })

  it("names the machines' link and the page on its host too", () => {
    const urls = keelUrls({ allowedHosts: [], machinesAddress: 'hub.example.com' }, [4747])
    expect(urls).toHaveLength(4)
    expect(new URL(urls[0]!).hostname).toBe('hub.example.com')
    expect(urls.slice(1)).toEqual(['https://hub.example.com', 'http://hub.example.com', 'http://hub.example.com:4747'])
  })

  it('is empty for a hub with no name of its own', () => {
    expect(keelUrls({ allowedHosts: [], machinesAddress: null }, [4747])).toEqual([])
  })
})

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
