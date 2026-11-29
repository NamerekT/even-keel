import { describe, expect, it } from 'vitest'
import type { LaunchEntry } from '../chain/model.js'
import { fail } from '../notice/notice.js'
import type { FeedLine } from '../sessions/transcript.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { ArchivedFeed } from './archive.js'
import { hubLogbook, type HubLogbookDeps } from './hub.js'
import { LogbookMcp } from './server.js'
import { backText, callerOf as callerOfScope, currentCaller, LogbookWatch } from './watch.js'

// A session's machine off the link (BTN-1782): the logbook answers from Tally's copy and tells the caller once the
// machine is back.

const PROJECT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const SCOPE: TasksScope = { project: PROJECT, task: 'ABC-7' }
const AT = '2026-11-20T14:31:05.000Z'
const copy: FeedLine[] = [
  { at: AT, kind: 'prompt', text: 'ABC-7', entry: 1 },
  { at: AT, kind: 'text', text: 'The gateway test is flaky.', entry: 3 },
]
const offline = async (): Promise<never> => Promise.reject(fail('machines.transcriptOffline', { name: 'laptop' }))
const launches: LaunchEntry[] = [
  { at: '2026-11-20T10:00:00.000Z', project: PROJECT, task: 'ABC-6', sessionId: 'old', machine: 'm1' },
  { at: '2026-11-20T12:00:00.000Z', project: PROJECT, task: 'ABC-7', sessionId: 'caller' },
]

function setup(overrides: Partial<HubLogbookDeps> = {}) {
  const online = new Set<string>()
  // Processes alive; the chats active with their current session.
  const live = new Set(['caller', 'chat-session'])
  const chats = new Map([['c1', 'chat-session']])
  const callers = {
    launches,
    chatSession: (project: string, chat: string) => (project === PROJECT ? chats.get(chat) : undefined),
    chatHolds: (sessionId: string) => [...chats.values()].includes(sessionId),
  }
  const watch = new LogbookWatch({ online: (machine) => online.has(machine), live: (caller) => live.has(caller) && currentCaller(caller, callers) })
  const callerOf = (scope: TasksScope) => callerOfScope(scope, callers)
  const archived: Record<string, ArchivedFeed> = { old: { lines: copy, workdir: 'C:/repo', last: AT }, hand: { lines: copy, workdir: 'C:/repo/src', last: AT } }
  const deps: HubLogbookDeps = {
    launches: () => launches,
    chatOf: async () => undefined,
    chatSessions: async () => [],
    record: offline,
    feed: offline,
    logbook: offline,
    projectOfFolder: (folder) => (folder.startsWith('C:/repo') ? PROJECT : undefined),
    machineOf: () => 'm1',
    nameOf: async () => 'laptop',
    accountOf: () => undefined,
    archive: async (sessionId) => archived[sessionId],
    missed: (scope, sessionId, machine, name) => {
      const caller = callerOf(scope)
      if (caller === undefined) return false
      watch.watch(caller, sessionId, machine, name)
      return true
    },
    notices: (scope) => {
      const caller = callerOf(scope)
      return caller === undefined ? [] : watch.take(caller)
    },
    ...overrides,
  }
  return { mcp: new LogbookMcp(hubLogbook(deps), '1.0.0'), online, live, watch, chats }
}

async function call(mcp: LogbookMcp, name: string, args: Record<string, unknown>, scope: TasksScope = SCOPE) {
  const reply = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, scope)) as {
    result: { content: { text: string }[]; isError?: boolean }
  }
  return { text: reply.result.content[0]!.text, error: reply.result.isError === true }
}

describe('the logbook with a machine off the link', () => {
  it("reads Tally's copy, numbered as the live read, and says how old it is", async () => {
    const { mcp } = setup()
    const read = await call(mcp, 'session_read', { session: 'old' })
    expect(read.error).toBe(false)
    expect(read.text).toMatch(/^Session old on laptop: lines of another session/)
    expect(read.text).toContain("Machine laptop is not connected to the hub now: these lines are Tally's copy as of 2026-11-20 14:31 UTC")
    expect(read.text).toContain('tells you in the answer to a later call once the machine is back')
    expect(read.text).toContain('#3 14:31 agent: The gateway test is flaky.')
    const found = await call(mcp, 'session_find', { session: 'old', words: 'flaky', results: true })
    expect(found.text).toContain("Tally's copy")
    expect(found.text).toContain('#3 14:31 agent:')
  })

  it('says the transcript is on the machine away when Tally keeps none or is off, and subagents stay there', async () => {
    const none = setup({ archive: async () => undefined })
    const read = await call(none.mcp, 'session_read', { session: 'old' })
    expect(read).toEqual({ error: true, text: expect.stringContaining('machine laptop, which is not connected to the hub now') })
    expect(read.text).toContain('Tally keeps no copy of it')
    const off = setup({ archive: undefined })
    expect((await call(off.mcp, 'session_read', { session: 'old' })).text).toContain('Tally keeps no copy of it')
    const subagents = await call(setup().mcp, 'session_find', { session: 'old', words: 'flaky', subagents: true })
    expect(subagents).toEqual({ error: true, text: expect.stringContaining('Subagents are read only on the session') })
  })

  it("proves a session known only by its folder by the copy's folder, and refuses another project's", async () => {
    const { mcp } = setup()
    expect((await call(mcp, 'session_read', { session: 'hand' })).error).toBe(false)
    const foreign = setup({ archive: async () => ({ lines: copy, workdir: 'D:/elsewhere', last: AT }) })
    expect((await call(foreign.mcp, 'session_read', { session: 'hand' })).text).toContain('knows no session hand of this project')
    expect((await call(mcp, 'session_read', { session: 'old' }, { project: OTHER, task: null })).text).toContain('knows no session old of this project')
  })

  it('tells the caller once, on its first call after the machine is back', async () => {
    const { mcp, online } = setup()
    await call(mcp, 'session_read', { session: 'old' })
    expect((await call(mcp, 'sessions_list', {})).text).not.toContain('connected again')
    online.add('m1')
    const back = await call(mcp, 'sessions_list', {})
    expect(back.text.startsWith(`${backText('laptop', 'old')}\n\n`)).toBe(true)
    expect((await call(mcp, 'sessions_list', {})).text).not.toContain('connected again')
  })

  it('tells nothing to a caller stopped or handed over meanwhile, and nothing without a task or chat to know the caller by', async () => {
    const { mcp, online, live, watch } = setup()
    await call(mcp, 'session_read', { session: 'old' })
    live.delete('caller')
    online.add('m1')
    expect(watch.take('nobody')).toEqual([])
    live.add('caller')
    expect((await call(mcp, 'sessions_list', {})).text).not.toContain('connected again')
    const bare = await call(mcp, 'session_read', { session: 'old' }, { project: PROJECT, task: null })
    expect(bare.text).not.toContain('tells you in the answer')
  })

  describe("a chat's session (BTN-1890)", () => {
    const CHAT: TasksScope = { project: PROJECT, task: null, chat: 'c1' }

    it('is told once, on its next call or hook after the machine is back', async () => {
      const { mcp, online, watch } = setup()
      expect((await call(mcp, 'session_read', { session: 'old' }, CHAT)).text).toContain('tells you in the answer to a later call')
      expect((await call(mcp, 'sessions_list', { task: 'ABC-6' }, CHAT)).text).not.toContain('connected again')
      online.add('m1')
      expect((await call(mcp, 'sessions_list', { task: 'ABC-6' }, CHAT)).text.startsWith(`${backText('laptop', 'old')}\n\n`)).toBe(true)
      expect((await call(mcp, 'sessions_list', { task: 'ABC-6' }, CHAT)).text).not.toContain('connected again')
      // The hook takes it by the session's id as well.
      online.delete('m1')
      await call(mcp, 'session_read', { session: 'old' }, CHAT)
      online.add('m1')
      expect(watch.take('chat-session')).toEqual([backText('laptop', 'old')])
    })

    it('is told nothing once its chat is archived or renewed into a new session', async () => {
      for (const change of ['archived', 'renewed'] as const) {
        const { mcp, online, watch, chats } = setup()
        await call(mcp, 'session_read', { session: 'old' }, CHAT)
        if (change === 'archived') chats.delete('c1')
        else chats.set('c1', 'next-session')
        online.add('m1')
        expect(watch.take('chat-session')).toEqual([])
        expect(watch.size).toBe(0)
      }
    })

    it('is told nothing for a chat the hub does not hold', async () => {
      const { mcp } = setup()
      expect((await call(mcp, 'session_read', { session: 'old' }, { ...CHAT, chat: 'c9' })).text).not.toContain('tells you in the answer')
    })
  })
})
