import { describe, expect, it, vi } from 'vitest'
import { SECRET_USE_PATH } from '../secret-requests/exec.js'
import { COMMANDS } from '../server-commands.js'
import { QUERIES } from '../server.js'
import { declaredPosts, lets, needOf, type Places } from './needs.js'
import { ownerRights, type Rights, type Role } from './rights.js'

const member = (roles: Record<string, Role>): Rights => ({ person: 'p2', owner: false, roles: new Map(Object.entries(roles)) })

/** POST routes `server.ts`, `server-tab.ts`, `server-app.ts` and `server-dictation.ts` answer by their path, neither a command nor a query. */
const BY_PATH = ['project/check', SECRET_USE_PATH.slice('/api/'.length), 'tab/open', 'tab/close', 'tab/engine', 'tab/warm', 'tab/input', 'tab/files', 'tab/download-act', 'tab/sign-out', 'tab/keep', 'app/say', 'app/move', 'dictation/live', 'dictation/audio']

describe('what a route asks for (BTN-2299)', () => {
  it('every command and query of the page has its action declared: one without it answers 404 to the owner too', () => {
    const names = [...Object.keys(COMMANDS), ...Object.keys(QUERIES)]
    expect(names.length).toBeGreaterThan(200)
    expect(names.filter((name) => needOf('POST', `/api/${name}`) === undefined)).toEqual([])
  })

  it('nothing stays declared of a command that is gone', () => {
    const known = new Set([...Object.keys(COMMANDS), ...Object.keys(QUERIES), ...BY_PATH])
    expect(declaredPosts().filter((name) => !known.has(name) && !name.startsWith('auth/'))).toEqual([])
  })

  it('knows a route by its method and its whole path', () => {
    expect(needOf('POST', '/api/chain/stop')).toEqual({ action: 'project.stop', by: ['project'], from: 'body' })
    expect(needOf('GET', '/api/chain/stop')).toBeUndefined()
    expect(needOf('POST', '/api/chain/stop/')).toBeUndefined()
    expect(needOf('POST', '/api/constructor')).toBeUndefined()
    expect(needOf('POST', '/api/state')).toBeUndefined()
    expect(needOf('GET', '/api/state')?.action).toBe('hub.everything')
    expect(needOf('GET', '/api/sessions/s-1/transcript')).toMatchObject({ action: 'project.view', by: ['session'], from: 'path' })
    expect(needOf('GET', '/api/sessions/s-1/checkpoint')?.action).toBe('hub.hooks')
    expect(needOf('GET', '/api/sessions/s-1/unheard-of')).toBeUndefined()
    expect(needOf('GET', '/api/stats/leaks/inside')?.action).toBe('hub.everything')
    // The frame of a mirrored tab comes with the key of its watch alone (BTN-2369).
    expect(needOf('GET', '/api/tab/asset')?.action).toBe('self')
    expect(needOf('POST', '/api/builtin/attach')).toMatchObject({ action: 'project.work', by: ['task'], from: 'query' })
  })
})

const places = (found: Partial<Record<keyof Places, Record<string, string[]>>>): Places => {
  const by = (kind: keyof Places) => async (value: string) => found[kind]?.[value] ?? []
  return { task: by('task'), session: by('session'), chat: by('chat'), secret: by('secret'), consent: by('consent') }
}

/** Asks as the server does: the need of the route, then the check. */
function ask(rights: Rights, method: string, target: string, body: Record<string, unknown> = {}, found?: Places) {
  const url = new URL(target, 'http://localhost')
  return lets(rights, needOf(method, url.pathname)!, { path: url.pathname, query: url.searchParams, body: async () => body }, found)
}

describe('lets (BTN-2299)', () => {
  it('finds the project in the body, the path or the query, wherever the route reads it', async () => {
    const lead = member({ a: 'lead' })
    const found = places({ task: { 'ABC-1': ['a'], 'XYZ-1': ['b'] }, session: { s1: ['a'], s2: ['b'] }, chat: { c1: ['a'], c2: ['b'] }, secret: { q1: ['a'], q2: ['b'] }, consent: { w1: ['a'], w2: ['b'] } })
    const cases: [string, string, Record<string, unknown>?][] = [
      ['POST', '/api/chain/stop', { project: 'a' }],
      ['GET', '/api/projects/a/vocabulary'],
      ['POST', '/api/task/ready', { task: 'ABC-1' }],
      ['GET', '/api/tasks/ABC-1'],
      ['POST', '/api/builtin/attach?task=ABC-1&name=a.png'],
      ['POST', '/api/session/mail/dismiss', { sessionId: 's1' }],
      ['GET', '/api/sessions/s1/files/a%20b.png'],
      ['GET', '/api/tab/watch?session=s1'],
      ['POST', '/api/chats/send', { id: 'c1' }],
      ['POST', '/api/secret/give', { id: 'q1' }],
      ['POST', '/api/consent/answer', { id: 'w1' }],
    ]
    for (const [method, target, body] of cases) {
      expect(await ask(lead, method, target, body, found), target).toBe(true)
      expect(await ask(member({ b: 'lead' }), method, target, body, found), `${target} of another project`).toBe(false)
    }
  })

  it("turns the browser's questions off only for whoever may change what they are kept in", async () => {
    const found = places({ consent: { w1: ['a'] } })
    for (const role of ['lead', 'participant'] as const) {
      expect(await ask(member({ a: role }), 'POST', '/api/consent/answer', { id: 'w1' }, found), role).toBe(true)
      expect(await ask(member({ a: role }), 'POST', '/api/consent/ownSite', { id: 'w1' }, found), role).toBe(role === 'lead')
      expect(await ask(member({ a: role }), 'POST', '/api/consent/askAgain', { project: 'a', site: 'example.com' }, found), role).toBe(role === 'lead')
      expect(await ask(member({ a: role }), 'POST', '/api/settings', {}, found), role).toBe(false)
    }
  })

  it('asks for the action in every project the thing may be of: two projects may share a key', async () => {
    const found = places({ task: { 'ABC-1': ['a', 'b'] } })
    expect(await ask(member({ a: 'lead', b: 'viewer' }), 'POST', '/api/task/ready', { task: 'ABC-1' }, found)).toBe(false)
    expect(await ask(member({ a: 'lead', b: 'participant' }), 'POST', '/api/task/ready', { task: 'ABC-1' }, found)).toBe(true)
  })

  it('checks each thing the request names: a relation reaches into the other task too', async () => {
    const found = places({ task: { 'ABC-1': ['a'], 'XYZ-1': ['b'] } })
    const both = { task: 'ABC-1', other: 'XYZ-1' }
    expect(await ask(member({ a: 'lead' }), 'POST', '/api/builtin/relate', both, found)).toBe(false)
    expect(await ask(member({ a: 'participant', b: 'participant' }), 'POST', '/api/builtin/relate', both, found)).toBe(true)
  })

  it('refuses what names no project it can find: it may be anybody\'s', async () => {
    const lead = member({ a: 'lead' })
    const found = places({})
    expect(await ask(lead, 'POST', '/api/task/ready', { task: 'ABC-9' }, found)).toBe(false)
    expect(await ask(lead, 'POST', '/api/task/ready', { task: 'ABC-9' })).toBe(false)
    // Without a project these reach every one of them, or the value every one inherits.
    for (const name of ['tasks/search', 'rules/set', 'notices/mute']) {
      expect(await ask(lead, 'POST', `/api/${name}`, {}, found), name).toBe(false)
      expect(await ask(lead, 'POST', `/api/${name}`, { project: '' }, found), name).toBe(false)
      expect(await ask(lead, 'POST', `/api/${name}`, { project: ['a'] }, found), name).toBe(false)
    }
  })

  it("passes an owner before the body is read or anything looked up, and refuses the hub's own without them too", async () => {
    const body = vi.fn(async () => ({}))
    const task = vi.fn(async () => [])
    const request = { path: '/api/task/ready', query: new URLSearchParams(), body }
    expect(await lets(ownerRights('p1'), needOf('POST', '/api/task/ready')!, request, { ...places({}), task })).toBe(true)
    expect(await lets(member({ a: 'lead' }), needOf('POST', '/api/account/add')!, { ...request, path: '/api/account/add' }, undefined)).toBe(false)
    expect(body).not.toHaveBeenCalled()
    expect(task).not.toHaveBeenCalled()
  })
})
