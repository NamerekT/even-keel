import { describe, expect, it } from 'vitest'
import type { MachineContext } from './machine-context.js'
import { folderOf, keelUrls, liveCallers } from './machine-packages.js'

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

describe('folderOf (BTN-2211)', () => {
  const chat = '00000000-0000-4000-8000-000000000001'
  const sessions = [
    { task: 'ABC-1', lamp: 'finished', cwd: '/work/old' },
    { task: 'ABC-1', lamp: 'error', ended: true, cwd: '/work/broken' },
    { task: 'ABC-1', lamp: 'working', cwd: '/work/new' },
    { task: 'ABC-2', lamp: 'finished', cwd: '/work/two' },
    { task: 'ABC-3', lamp: 'working', cwd: '' },
    { task: chat, lamp: 'waiting', cwd: '/work/chat' },
  ] as unknown as MachineContext['sessions']
  const folder = (caller: { task?: string; chat?: string }) => folderOf(sessions, { project: 'p1', ...caller })

  it("is the living session's, or the last known one's once nobody lives", () => {
    expect(folder({ task: 'ABC-1' })).toBe('/work/new')
    expect(folder({ task: 'ABC-2' })).toBe('/work/two')
    expect(folder({ chat })).toBe('/work/chat')
  })

  it('is not known for a session without one or of nobody', () => {
    expect(folder({ task: 'ABC-3' })).toBeUndefined()
    expect(folder({ task: 'ABC-9' })).toBeUndefined()
  })
})
