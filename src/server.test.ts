import { rmSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventHub, formatEvent } from './events.js'
import { guardHosts } from './guard.js'
import { RULE, serverFixture, STANDARD } from '../test/server.fixture.js'
import { textNotice } from './notice/notice.js'
import type { NotifyControl } from './notify/control.js'

const refusal = (text: string) => ({ error: text, notice: textNotice(text) })

describe('Even Keel HTTP server', () => {
  let hub: EventHub
  let publicDir: string
  let calls: unknown[][]
  let base: string
  let close: () => Promise<void>

  beforeEach(async () => {
    ;({ hub, publicDir, calls, base, close } = await serverFixture())
  })

  afterEach(async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  })

  it('refuses a foreign Host and a foreign Origin before any route', async () => {
    const send = (method: string, path: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const { hostname, port } = new URL(base)
        request({ hostname, port, method, path, headers }, (response) => {
          response.resume()
          resolve(response.statusCode ?? 0)
        })
          .on('error', reject)
          .end(method === 'POST' ? JSON.stringify({ project: 'ABC' }) : undefined)
      })
    expect(await send('GET', '/api/state', { host: 'evil.example.net:4747' })).toBe(403)
    expect(await send('POST', '/api/chain/start', { origin: 'https://evil.example.net' })).toBe(403)
    expect(calls).toEqual([])
    expect(await send('POST', '/api/chain/start', { host: 'localhost:4747', origin: 'http://localhost:5173', 'content-type': 'application/json' })).toBe(403)
    expect(await send('POST', '/api/chain/start', { host: 'localhost:4747', origin: 'http://localhost:4747', 'content-type': 'text/plain' })).toBe(415)
    expect(calls).toEqual([])
    expect(await send('POST', '/api/chain/start', { host: 'localhost:4747', origin: 'http://localhost:4747', 'content-type': 'application/json' })).toBe(200)
    expect(calls).toEqual([['start', 'ABC']])
  })

  it('serves the page at the root', async () => {
    const response = await fetch(base + '/')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/text\/html/)
    expect(await response.text()).toContain('Even Keel')
  })

  it.each(['/', '/stats', '/p/ABC', '/index.html'])('protects the HTML document at %s', async (route) => {
    const response = await fetch(base + route)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const policy = response.headers.get('content-security-policy')
    for (const directive of ["frame-ancestors 'none'", "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'none'", "img-src 'self' data: blob:", "media-src 'self' data: blob:"]) {
      expect(policy).toContain(directive)
    }
  })

  it('names what a mirrored tab shows by the address of the page: its frame has no origin (BTN-2369)', async () => {
    const policy = (await fetch(base + '/')).headers.get('content-security-policy')!
    const { host } = new URL(base)
    for (const kind of ['style-src', 'img-src', 'font-src']) expect(policy.split('; ').find((each) => each.startsWith(kind))).toContain(` http://${host}/api/tab/asset https://${host}/api/tab/asset`)
    expect(policy).toContain("frame-src 'self' data:")
    expect(policy.split('; ')).toContain("script-src 'self'")
  })

  it.each(['/', '/api/state', '/nope.txt', '/api/nope', '/api/tasks/ABC-1/files/shot%201.png'])('disables content sniffing on %s', async (route) => {
    const response = await fetch(base + route)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    await response.arrayBuffer()
  })

  it('passes an answer with its files on, past the usual body limit', async () => {
    const big = Buffer.alloc(100 * 1024, 'a').toString('base64')
    const body = {
      project: 'ABC',
      task: 'ABC-1',
      sessionId: '0a1b2c3d',
      ask: 'toolu_1',
      answers: { 'Which color?': 'Blue' },
      text: 'Also this',
      files: [{ name: 'a.txt', data: Buffer.from('hello').toString('base64') }, { name: 'big.txt', data: big }],
    }
    const response = await fetch(base + '/api/session/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(response.status).toBe(200)
    const [, request] = calls.find(([name]) => name === 'answer')! as [string, { files: { name: string; text: string }[] }]
    expect(request).toMatchObject({ project: 'ABC', task: 'ABC-1', sessionId: '0a1b2c3d', ask: 'toolu_1', answers: { 'Which color?': 'Blue' }, text: 'Also this' })
    expect(request.files[0]).toEqual({ name: 'a.txt', text: 'hello' })
    expect(request.files[1]?.text.length).toBe(100 * 1024)
  })

  it("catches the machine's mirror up before a command and a query, not before a read", async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
    const order: string[] = []
    ;({ hub, publicDir, calls, base, close } = await serverFixture({ catchUp: async () => void order.push('catchUp') }))
    const post = (path: string) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC' }) })
    await (await fetch(base + '/api/state')).arrayBuffer()
    expect(order).toEqual([])
    expect((await post('/api/chain/start')).status).toBe(200)
    order.push(...calls.map(([name]) => String(name)))
    expect(order).toEqual(['catchUp', 'start'])
    await (await post('/api/forward/carry')).arrayBuffer()
    expect(order.filter((name) => name === 'catchUp')).toHaveLength(2)
    expect((await post('/api/nope')).status).toBe(404)
    expect(order.filter((name) => name === 'catchUp')).toHaveLength(2)
  })

  it("catches up whole before a command that reads the mirror, and not at all before one of the hub's own settings (BTN-2068) or a stop of a command (BTN-2146)", async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
    const wholes: (boolean | undefined)[] = []
    ;({ hub, publicDir, calls, base, close } = await serverFixture({ catchUp: async (whole?: boolean) => void wholes.push(whole) }))
    const post = (path: string, body: object) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post('/api/chain/unattended', { on: true })).status).toBe(200)
    expect((await post('/api/notify/quiet', { quiet: null })).status).not.toBe(404)
    expect((await post('/api/session/command/stop', { sessionId: '0a1b2c3d', tool: 'toolu_1', title: 'Wait for the log' })).status).toBe(200)
    expect(wholes).toEqual([])
    expect((await post('/api/chain/start', { project: 'ABC' })).status).toBe(200)
    expect(wholes).toEqual([true])
  })

  it("sends the state frame right after a command's answer, inside the window of a frame built just before (BTN-2068)", async () => {
    const frames: string[] = []
    hub.subscribe((frame) => frames.push(frame))
    hub.broadcastSoon('state', () => ({ n: 1 }))
    const answer = await fetch(base + '/api/chain/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC' }) })
    expect(answer.status).toBe(200)
    const { state } = (await answer.json()) as { state: number }
    await new Promise((resolve) => setImmediate(resolve))
    expect(frames).toHaveLength(3)
    expect(frames[2]).toBe(formatEvent('stateBuilt', { call: state }))
  })

  it('refuses an answer without its session', async () => {
    const response = await fetch(base + '/api/session/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', task: 'ABC-1', ask: null }) })
    expect(response.status).toBe(400)
    expect((await response.json()).notice).toMatchObject({ code: 'request.required', params: { field: 'sessionId' } })
  })


  it('passes on the toast buttons: closing one version and turning the toasts off', async () => {
    expect((await fetch(base + '/api/updates/dismiss', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: '0.2.0' }) })).status).toBe(200)
    expect((await fetch(base + '/api/updates/mute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(200)
    expect(calls).toContainEqual(['dismiss', '0.2.0'])
    expect(calls).toContainEqual(['mute'])
    const refused = await fetch(base + '/api/updates/dismiss', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(refused.status).toBe(400)
    expect((await refused.json()).notice).toMatchObject({ code: 'request.required', params: { field: 'version' } })
  })

  it('passes on the "Test projects" switches of the projects list and /stats (BTN-1364)', async () => {
    const post = (body: unknown) => fetch(base + '/api/view/tests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ page: 'home', on: true })).status).toBe(200)
    expect((await post({ page: 'stats', on: false })).status).toBe(200)
    expect(calls).toContainEqual(['showTests', 'home', true])
    expect(calls).toContainEqual(['showTests', 'stats', false])
    for (const [body, field] of [[{ page: 'tasks', on: true }, 'page'], [{ page: 'home' }, 'on']] as const) {
      const refused = await post(body)
      expect(refused.status).toBe(400)
      expect((await refused.json()).notice).toMatchObject({ code: 'request.required', params: { field } })
    }
  })

  it('passes on the banner buttons: "Got it" marks and a kind turned off or back (BTN-759)', async () => {
    const post = (path: string, body: unknown) => fetch(base + `/api/notices/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post('dismiss', { entries: { 'protection.remote@id-abc': '[]' } })).status).toBe(200)
    expect((await post('mute', { project: null, kind: 'cli.versions', shown: false })).status).toBe(200)
    expect((await post('mute', { project: 'ABC', kind: 'protection.remote', shown: null })).status).toBe(200)
    expect(calls).toContainEqual(['dismissNotices', { 'protection.remote@id-abc': '[]' }])
    expect(calls).toContainEqual(['muteNotice', null, 'cli.versions', false])
    expect(calls).toContainEqual(['muteNotice', 'ABC', 'protection.remote', null])
    const refusals = [
      ['dismiss', { entries: { a: 1 } }, 'entries'],
      ['mute', { project: null, kind: 'chain.paused', shown: false }, 'kind'],
      ['mute', { project: null, kind: 'usage.unread', shown: 'no' }, 'shown'],
    ] as const
    for (const [path, body, field] of refusals) {
      const refused = await post(path, body)
      expect(refused.status).toBe(400)
      expect((await refused.json()).notice).toMatchObject({ code: 'request.required', params: { field } })
    }
  })

  it('passes on the switches of a rules file at either level and refuses a wrong file or field (BTN-2183)', async () => {
    const post = (body: unknown) => fetch(base + '/api/rules/set', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ project: null, place: 'user', file: 'ts/style.md', switches: { strict: true } })).status).toBe(200)
    expect((await post({ project: 'ABC', place: 'project', file: 'api.md', switches: { on: null, except: [' *.test.ts '] } })).status).toBe(200)
    expect(calls).toContainEqual(['setRuleFile', null, { place: 'user', file: 'ts/style.md' }, { strict: true }])
    expect(calls).toContainEqual(['setRuleFile', 'ABC', { place: 'project', file: 'api.md' }, { on: null, except: ['*.test.ts'] }])
    const refusals = [
      [{ project: null, place: 'project', file: 'api.md', switches: { on: false } }, 'project'],
      [{ project: 'ABC', place: 'team', file: 'api.md', switches: { on: false } }, 'place'],
      [{ project: 'ABC', place: 'user', file: '../api.md', switches: { on: false } }, 'file'],
      [{ project: 'ABC', place: 'user', file: 'api.md', switches: { strictly: null } }, 'switches'],
      [{ project: 'ABC', place: 'user', file: 'api.md', switches: {} }, 'switches'],
      [{ project: 'ABC', place: 'user', file: 'api.md', switches: { on: 'no' } }, 'switches'],
    ] as const
    for (const [body, field] of refusals) {
      const refused = await post(body)
      expect(refused.status).toBe(400)
      expect((await refused.json()).notice).toMatchObject({ code: 'request.required', params: { field } })
    }
  })

  it("passes on a browser's hotkeys and refuses a broken id or layout (BTN-880)", async () => {
    const post = (body: unknown) => fetch(base + '/api/hotkeys/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ browser: 'browser-example-0001', bindings: { chainRun: 'Mod+Shift+Enter' } })).status).toBe(200)
    expect((await post({ browser: 'browser-example-0001', bindings: {} })).status).toBe(200)
    expect(calls).toContainEqual(['saveHotkeys', 'browser-example-0001', { chainRun: 'Mod+Shift+Enter' }])
    expect(calls).toContainEqual(['saveHotkeys', 'browser-example-0001', {}])
    const refusals = [
      [{ browser: 'short', bindings: {} }, 'browser'],
      [{ browser: 'browser example 0001', bindings: {} }, 'browser'],
      [{ browser: 'browser-example-0001', bindings: { chainRun: 'Enter+Mod' } }, 'bindings'],
      [{ browser: 'browser-example-0001', bindings: { other: 'Mod+K' } }, 'bindings'],
    ] as const
    for (const [body, field] of refusals) {
      const refused = await post(body)
      expect(refused.status).toBe(400)
      expect((await refused.json()).notice).toMatchObject({ code: 'request.required', params: { field } })
    }
  })

  it('passes on the update window and the restart: update, revert, restart and closing the result', async () => {
    for (const command of ['install', 'revert', 'restart', 'seen']) {
      expect((await fetch(base + `/api/updates/${command}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(200)
    }
    expect(calls).toEqual(expect.arrayContaining([['installUpdate'], ['revertUpdate'], ['restartService'], ['closeUpdateResult']]))
  })

  it('passes on the update process asking keep-warm to ping ahead of its stop (BTN-1527)', async () => {
    const post = (body: unknown) => fetch(base + '/api/updates/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ ms: 240_000 })).status).toBe(200)
    expect(calls).toContainEqual(['warmAhead', 240_000])
    expect((await post({})).status).toBe(400)
  })

  it('refuses settings without the milestone switch', async () => {
    const body = {
      project: 'ABC',
      prompt: '',
      beforeStart: [],
      check: [],
      afterGreen: [],
      ci: { guard: true, kinds: [], waitMinutes: null, recheckMain: true, fixTask: false },
      pullRequests: false,
      fillMilestone: 'yes',
    }
    const response = await fetch(base + '/api/project/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(response.status).toBe(400)
    expect((await response.json()).notice).toMatchObject({ code: 'request.required', params: { field: 'fillMilestone' } })
  })

  it('refuses CI settings with an unknown CI, a wait that is not whole minutes or a missing switch', async () => {
    const bad = [
      undefined,
      { guard: true, kinds: ['jenkins'], waitMinutes: null, recheckMain: true, fixTask: false },
      { guard: true, kinds: [], waitMinutes: -5, recheckMain: true, fixTask: false },
      { guard: true, kinds: [], waitMinutes: 1.5, recheckMain: true, fixTask: false },
      { guard: true, kinds: [], waitMinutes: null, fixTask: false },
      { guard: true, kinds: [], waitMinutes: null, recheckMain: true },
      { guard: true, kinds: [], waitMinutes: null, recheckMain: true, fixTask: false, rerunFailed: 'yes' },
      { kinds: [], waitMinutes: null, recheckMain: true, fixTask: false },
    ]
    for (const ci of bad) {
      const body = { project: 'ABC', prompt: '', beforeStart: [], check: [], afterGreen: [], ci }
      const response = await fetch(base + '/api/project/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      expect(response.status).toBe(400)
      expect((await response.json()).notice).toMatchObject({ code: 'request.required', params: { field: 'ci' } })
    }
  })

  it('refuses settings whose commands are not a list of strings', async () => {
    const cases = [
      ['beforeStart', { beforeStart: 'npm ci', check: [], afterGreen: [] }],
      ['check', { beforeStart: [], check: [1], afterGreen: [] }],
      ['afterGreen', { beforeStart: [], check: [] }],
    ] as const
    for (const [field, lists] of cases) {
      const body = { project: 'ABC', prompt: '', ...lists, ci: { guard: true, kinds: [], waitMinutes: null, recheckMain: true, fixTask: false } }
      const response = await fetch(base + '/api/project/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      expect(response.status).toBe(400)
      expect((await response.json()).notice).toMatchObject({ code: 'request.required', params: { field } })
    }
  })

  it('gives the merge hook the check commands and the main branch of a chain session and 404 for any other', async () => {
    const found = await fetch(base + '/api/sessions/chain-session/check')
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ commands: ['npm test'], branch: 'master', standards: [STANDARD], rules: [RULE] })
    expect((await fetch(base + '/api/sessions/other/check')).status).toBe(404)
  })

  it('takes the report of a passed check before the merge from a chain session, 404 for any other, 400 without a tree', async () => {
    const report = { tree: 'a'.repeat(40), commands: ['npm test'] }
    const post = (id: string, body: unknown) => fetch(base + `/api/sessions/${id}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post('chain-session', report)).status).toBe(200)
    expect(calls).toContainEqual(['checkReport', 'chain-session', report])
    expect((await post('other', report)).status).toBe(404)
    expect((await post('chain-session', { tree: 'HEAD', commands: [] })).status).toBe(400)
  })

  it('answers the merge hook which of the branch files an outsider task holds, 404 for another session, 400 without files (BTN-1207)', async () => {
    const post = (id: string, body: unknown) => fetch(base + `/api/sessions/${id}/outsider`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const files = ['src/a.ts', '.github/workflows/ci.yml']
    const held = await post('chain-session', { files })
    expect(held.status).toBe(200)
    expect(await held.json()).toEqual({ held: ['.github/workflows/ci.yml'] })
    expect(calls).toContainEqual(['outsiderFiles', 'chain-session', files])
    expect((await post('other', { files })).status).toBe(404)
    expect((await post('chain-session', { files: [1] })).status).toBe(400)
    expect((await post('chain-session', {})).status).toBe(400)
  })

  it('answers the shell hook on the full test run already under way, 400 without the folder (BTN-2423)', async () => {
    const post = (id: string, body: unknown) => fetch(base + `/api/sessions/${id}/tests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const asked = await post('chain-session', { command: 'npm test', cwd: '/abc' })
    expect(asked.status).toBe(200)
    expect(await asked.json()).toEqual({ running: { id: 'b1', since: '', others: false } })
    expect(calls).toContainEqual(['testRun', 'chain-session', 'npm test', '/abc'])
    expect(await (await post('other', { command: 'npm test', cwd: '/abc' })).json()).toEqual({ running: null })
    expect((await post('chain-session', { command: 'npm test' })).status).toBe(400)
  })

  it('answers the browser hook which of the named HTML files no tab shows, 400 without them (BTN-2574)', async () => {
    const post = (id: string, body: unknown) => fetch(base + `/api/sessions/${id}/pages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const asked = await post('chat-session', { files: ['/work/a.html'] })
    expect(asked.status).toBe(200)
    expect(await asked.json()).toEqual({ pages: [{ path: '/work/a.html', file: 'a.html' }] })
    expect(await (await post('other', { files: ['/work/a.html'] })).json()).toEqual({ pages: [] })
    expect((await post('chat-session', {})).status).toBe(400)
  })

  it("gives the standards hook the standards of a chain session, a project chat's rules alone and 404 for any other", async () => {
    const found = await fetch(base + '/api/sessions/chain-session/standards')
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ standards: [STANDARD], rules: [RULE] })
    const chat = await fetch(base + '/api/sessions/chat-session/standards')
    expect(chat.status).toBe(200)
    expect(await chat.json()).toEqual({ standards: [], rules: [RULE] })
    expect((await fetch(base + '/api/sessions/chat-session/check')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/other/standards')).status).toBe(404)
  })

  it('gives the mailbox hook what waits for a chain session on its event and 404 for any other', async () => {
    const post = (id: string, body: unknown) => fetch(base + `/api/sessions/${id}/mail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const found = await post('chain-session', { event: 'PostToolUse' })
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ message: 'mail on PostToolUse' })
    expect(await (await post('chain-session', { event: 'Stop' })).json()).toEqual({ message: null })
    expect((await post('other', { event: 'Stop' })).status).toBe(404)
    const bad = await post('chain-session', { event: 'resume' })
    expect(bad.status).toBe(400)
    expect((await bad.json()).notice).toMatchObject({ code: 'request.required', params: { field: 'event' } })
  })

  it('dismisses the returned messages of a session', async () => {
    const response = await fetch(base + '/api/session/mail/dismiss', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: '0a1b2c3d' }) })
    expect(response.status).toBe(200)
    expect(calls).toContainEqual(['dismissMail', '0a1b2c3d'])
  })

  it('stops a command of a session by its call (BTN-2129)', async () => {
    const post = (body: unknown) => fetch(base + '/api/session/command/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ sessionId: '0a1b2c3d', tool: 'toolu_1', title: 'Wait for the log' })).status).toBe(200)
    expect(calls).toContainEqual(['stopCommand', '0a1b2c3d', 'toolu_1', 'Wait for the log'])
    expect((await post({ sessionId: '0a1b2c3d', title: 'Wait for the log' })).status).toBe(400)
  })

  it('arms and cancels the sign-in of a chat card', async () => {
    const post = (path: string) => fetch(base + `/api/session/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: '0a1b2c3d' }) })
    expect((await post('signin')).status).toBe(200)
    expect((await post('signin/cancel')).status).toBe(200)
    expect(calls).toContainEqual(['signIn', '0a1b2c3d'])
    expect(calls).toContainEqual(['cancelSignIn', '0a1b2c3d'])
  })

  it('tells the sign-in cards of a token or a key replaced in a folder of the hub (BTN-2600)', async () => {
    const post = (body: unknown) => fetch(base + '/api/account/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ account: 'work', key: 'sk-fake' })).status).toBe(200)
    expect(calls).toContainEqual(['secretReplaced', 'work'])
    expect((await post({ account: 'refused', key: 'sk-fake' })).status).not.toBe(200)
    expect(calls).not.toContainEqual(['secretReplaced', 'refused'])
  })

  it('serves the state as JSON', async () => {
    const response = await fetch(base + '/api/state')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ chain: [] })
  })

  it('answers 404 for an unknown path and refuses to leave the public folder', async () => {
    expect((await fetch(base + '/nope.txt')).status).toBe(404)
    for (const escape of ['/..%2fpackage.json', '/..%5c..%5cpackage.json', '/%2e%2e/%2e%2e/package.json']) {
      expect((await fetch(base + escape)).status, escape).toBe(404)
    }
  })

  it('answers client routes with the page so a reload keeps the screen', async () => {
    for (const route of ['/p/ABC', '/p/ABC/', '/some/deep/route']) {
      const response = await fetch(base + route)
      expect(response.status, route).toBe(200)
      expect(response.headers.get('content-type'), route).toMatch(/text\/html/)
      expect(await response.text(), route).toContain('Even Keel')
    }
    expect((await fetch(base + '/assets/missing.js')).status).toBe(404)
    expect((await fetch(base + '/api/nope')).status).toBe(404)
  })

  it('tells how to build the client when the page is missing', async () => {
    rmSync(join(publicDir, 'index.html'))
    for (const route of ['/', '/p/ABC']) {
      const response = await fetch(base + route)
      expect(response.status, route).toBe(503)
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(await response.text(), route).toMatch(/npm run build/)
    }
  })

  it('streams the current state first and then broadcasts', async () => {
    const controller = new AbortController()
    const response = await fetch(base + '/api/events', { signal: controller.signal })
    expect(response.headers.get('content-type')).toMatch(/text\/event-stream/)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')

    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('event: state')) text += decoder.decode((await reader.read()).value)

    hub.broadcast('ping', { n: 1 })
    while (!text.includes('event: ping')) text += decoder.decode((await reader.read()).value)

    expect(text).toContain('event: state\ndata: {"chain":[]}\n\n')
    expect(text).toContain('event: ping\ndata: {"n":1}\n\n')
    controller.abort()
  })

  it('remembers which app a message of the page came from, none for one from elsewhere (BTN-2572)', async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
    const wrote = vi.fn()
    const chats = { projectOfChat: async () => 'ABC', send: async () => ({}), renew: async () => ({ project: 'ABC', id: 'c2' }) }
    ;({ hub, publicDir, calls, base, close } = await serverFixture({ apps: { wrote } as never, chats: chats as never }))
    const post = (path: string, body: object) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const answer = { project: 'ABC', task: 'ABC-1', sessionId: '0a1b2c3d', ask: null, answers: {}, text: 'Show it' }
    const choice = { account: 'main', text: 'Show it' }

    await post('/api/session/answer', { ...answer, app: 'app-1' })
    await post('/api/session/answer', answer)
    await post('/api/chats/send', { id: 'c1', text: 'Show it', app: 'app-1' })
    await post('/api/chats/renew', { id: 'c1', ...choice, app: 'app-1' })

    expect(wrote.mock.calls).toEqual([['ABC', 'ABC-1', 'app-1', undefined], ['ABC', 'ABC-1', undefined, undefined], ['ABC', 'c1', 'app-1', undefined], ['ABC', 'c2', 'app-1', undefined]])
  })

  it('joins the stream of a desktop app to its pushes and leaves with it, an odd id gets the plain stream (BTN-2363)', async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
    const apps: string[] = []
    const appOpened = (app: string, write: (frame: string) => void) => {
      apps.push(app)
      write(formatEvent('appPush', { title: 'shop-app' }))
      return () => void apps.push(`-${app}`)
    }
    ;({ hub, publicDir, calls, base, close } = await serverFixture({ notify: { appOpened } as unknown as NotifyControl }))
    const app = '0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11'
    const controller = new AbortController()
    const reader = (await fetch(`${base}/api/events?app=${app}`, { signal: controller.signal })).body!.getReader()
    let text = ''
    while (!text.includes('event: appPush')) text += new TextDecoder().decode((await reader.read()).value)
    expect(text.indexOf('event: state')).toBeLessThan(text.indexOf('event: appPush'))
    controller.abort()
    await expect.poll(() => apps).toEqual([app, `-${app}`])
    const odd = new AbortController()
    await (await fetch(`${base}/api/events?app=short`, { signal: odd.signal })).body!.getReader().read()
    odd.abort()
    expect(apps).toHaveLength(2)
  })

  const post = (path: string, body?: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

  it('drives the chain through POST commands and acknowledges them', async () => {
    const response = await post('/api/chain/start', { project: 'ABC' })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, state: expect.any(Number) })

    await post('/api/chain/resume', { project: 'ABC' })
    await post('/api/chain/stop', { project: 'ABC' })
    await post('/api/chain/stopAfter', { project: 'ABC', on: true })
    await post('/api/chain/dequeue', { project: 'XYZ' })
    await post('/api/chain/order', { project: 'ABC', order: ['ABC-2', 'ABC-1'] })
    await post('/api/chain/queue', { order: ['XYZ', 'OPS'] })
    await post('/api/chain/order', { project: 'ABC', order: ['ABC-1', 'ABC-2'], stops: [{ id: 'stop-1', before: 'ABC-2', milestone: null }] })
    await post('/api/chain/stop/add', { project: 'ABC', before: 'ABC-2', milestone: null })
    await post('/api/chain/stop/add', { project: 'ABC', before: null, milestone: 'v1', until: '2026-12-19T09:00:00.000Z' })
    await post('/api/chain/stop/move', { project: 'ABC', id: 'stop-1', before: 'ABC-3', milestone: 'v1' })
    await post('/api/chain/stop/time', { project: 'ABC', id: 'stop-1', until: null })
    await post('/api/chain/stop/remove', { project: 'ABC', id: 'stop-1' })
    await post('/api/chain/skip', { project: 'ABC', task: 'ABC-1' })
    await post('/api/chain/unskip', { project: 'ABC', task: 'ABC-1' })
    await post('/api/chain/restart', { project: 'ABC', task: 'ABC-1' })
    const confirmed = { sessionId: 'quiet-session', since: '2026-10-27T11:00:00.000Z' }
    await post('/api/chain/restart', { project: 'ABC', task: 'ABC-1', confirmed })
    await post('/api/chain/dismiss', { project: 'ABC', task: 'ABC-0' })
    await post('/api/chain/unattended', { on: true })
    await post('/api/chain/trim', { on: false })
    expect(calls).toEqual([
      ['start', 'ABC'],
      ['resume', 'ABC'],
      ['stop', 'ABC'],
      ['stopAfter', 'ABC', true],
      ['dequeue', 'XYZ'],
      ['reorder', 'ABC', ['ABC-2', 'ABC-1']],
      ['requeue', ['XYZ', 'OPS'], undefined],
      ['reorder', 'ABC', ['ABC-1', 'ABC-2'], [{ id: 'stop-1', before: 'ABC-2', milestone: null }]],
      ['addStop', 'ABC', { before: 'ABC-2', milestone: null }],
      ['addStop', 'ABC', { before: null, milestone: 'v1', until: '2026-12-19T09:00:00.000Z' }],
      ['moveStop', 'ABC', 'stop-1', { before: 'ABC-3', milestone: 'v1' }],
      ['timeStop', 'ABC', 'stop-1', null],
      ['removeStop', 'ABC', 'stop-1'],
      ['skip', 'ABC', 'ABC-1'],
      ['unskip', 'ABC', 'ABC-1'],
      ['restart', 'ABC', 'ABC-1', undefined],
      ['restart', 'ABC', 'ABC-1', confirmed],
      ['dismiss', 'ABC', 'ABC-0'],
      ['setUnattended', true],
      ['setTrimTools', false],
    ])
  })

  it('serves what sessions of a project get, 404 for an unknown project', async () => {
    const response = await fetch(base + '/api/projects/ABC/tools')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ project: 'ABC' })
    expect((await fetch(base + '/api/projects/QQQ/tools')).status).toBe(404)
  })

  it("serves the tracker's statuses and labels of a project by its id, 404 when the tracker gives none", async () => {
    const response = await fetch(base + '/api/projects/0b1c2d3e/vocabulary')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ statuses: [{ name: 'Open', category: 'ToDo' }], labels: ['bug'] })
    expect((await fetch(base + '/api/projects/QQQ/vocabulary')).status).toBe(404)
    const failed = await fetch(base + '/api/projects/down/vocabulary')
    expect(failed.status).toBe(400)
    expect(await failed.json()).toEqual(refusal('github: HTTP 502'))
  })

  it("answers a profile's statuses, null when it names none", async () => {
    const statuses = await fetch(base + '/api/profiles/statuses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'p-huly' }) })
    expect(await statuses.json()).toEqual([{ name: 'Todo', category: 'ToDo' }, { name: 'In Review', category: 'Active' }])
    const none = await fetch(base + '/api/profiles/statuses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'p-gone' }) })
    expect(await none.json()).toBeNull()
  })

  it('answers the shared rules files with their masks, whatever the projects are', async () => {
    const rules = await fetch(base + '/api/rules/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(await rules.json()).toEqual([{ file: 'comments.md', paths: ['**/*.ts'] }, { file: 'language.md', paths: [] }])
  })

  it("saves a profile's and a source's status moves, refusing a move that is no status name", async () => {
    const moves = { start: 'In Progress', review: null, done: 'Done' }
    expect((await fetch(base + '/api/profiles/moves', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'p-huly', moves }) })).status).toBe(200)
    expect((await fetch(base + '/api/project/moves', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', feed: null, moves: {} }) })).status).toBe(200)
    expect((await fetch(base + '/api/project/moves', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', feed: 'f1', moves: { review: 'In Review' } }) })).status).toBe(200)
    const refused = await fetch(base + '/api/profiles/moves', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'p-huly', moves: { done: null } }) })
    expect(refused.status).toBe(400)
    expect(calls).toContainEqual(['profileMoves', 'p-huly', moves])
    expect(calls).toContainEqual(['sourceMoves', 'ABC', null, {}])
    expect(calls).toContainEqual(['sourceMoves', 'ABC', 'f1', { review: 'In Review' }])
  })

  it("saves a project's milestone order, refusing one that is no list of names", async () => {
    expect((await fetch(base + '/api/project/milestone-order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', order: ['Beta', 'MVP'] }) })).status).toBe(200)
    expect((await fetch(base + '/api/project/milestone-order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', order: [] }) })).status).toBe(200)
    expect((await fetch(base + '/api/project/milestone-order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'ABC', order: 'Beta' }) })).status).toBe(400)
    expect(calls).toContainEqual(['milestoneOrder', 'ABC', ['Beta', 'MVP']])
    expect(calls).toContainEqual(['milestoneOrder', 'ABC', []])
  })

  it("serves the card of a task with its agent's active time from the stats, 404 when no tracker gives one", async () => {
    const response = await fetch(base + '/api/tasks/ABC-1')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: 'ABC-1', activeS: 2040 })
    expect(await (await fetch(base + '/api/tasks/ABC-3')).json()).toEqual({ id: 'ABC-3', activeS: null })
    expect((await fetch(base + '/api/tasks/ABC-2')).status).toBe(404)
    expect((await fetch(base + '/api/tasks/nope')).status).toBe(400)
    const failed = await fetch(base + '/api/tasks/ABC-9')
    expect(failed.status).toBe(400)
    expect(await failed.json()).toEqual(refusal('huly: issue ABC-9 not found'))
  })

  it("serves a parent's card with its own time and the time and estimate with every subtask, the subtask list left out (BTN-1438)", async () => {
    expect(await (await fetch(base + '/api/tasks/ABC-5')).json()).toEqual({ id: 'ABC-5', estimate: 20, activeS: null, subtree: { estimate: 50, activeS: 2340 } })
  })

  it('passes a file of a task through, 404 for a file the task does not have', async () => {
    const response = await fetch(base + '/api/tasks/ABC-1/files/shot%201.png')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-length')).toBe('4')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-disposition')).toBe('inline')
    expect(await response.text()).toBe('PNG!')
    expect((await fetch(base + '/api/tasks/ABC-1/files/other.png')).status).toBe(404)
    expect((await fetch(base + '/api/tasks/ABC-2/files/shot%201.png')).status).toBe(404)
    expect((await fetch(base + '/api/tasks/nope/files/shot%201.png')).status).toBe(400)
    expect((await fetch(base + '/api/tasks/ABC-9/files/shot%201.png')).status).toBe(400)
  })

  it('makes a file that is not a picture, video or PDF a download, so it never runs on the page origin', async () => {
    const response = await fetch(base + '/api/tasks/ABC-1/files/page.html')
    expect(response.headers.get('content-type')).toBe('text/html')
    expect(response.headers.get('content-disposition')).toBe('attachment')
    expect(response.headers.get('content-security-policy')).toBe('sandbox')
  })

  it('shows an SVG in place under a policy that runs none of its scripts, its inline styles and SMIL kept', async () => {
    const response = await fetch(base + '/api/tasks/ABC-1/files/drawing.svg')
    expect(response.headers.get('content-type')).toBe('image/svg+xml')
    expect(response.headers.get('content-disposition')).toBe('inline')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await response.text()).toBe('<svg/>')
  })

  it('moves a backlog task to Todo', async () => {
    expect((await post('/api/task/ready', { task: 'ABC-1' })).status).toBe(200)
    expect(calls).toEqual([['ready', 'ABC-1']])
    expect((await post('/api/task/ready', {})).status).toBe(400)
    expect((await post('/api/task/ready', { task: 'ABC-9' })).status).toBe(400)
  })

  it('moves a task into a milestone or out of any, and reads a project out of turn', async () => {
    expect((await post('/api/task/milestone', { task: 'ABC-1', milestone: 'm-1' })).status).toBe(200)
    expect((await post('/api/task/milestone', { task: 'ABC-1', milestone: null })).status).toBe(200)
    expect((await post('/api/task/milestone', { task: 'ABC-1' })).status).toBe(400)
    expect((await post('/api/chain/refresh', { project: 'ABC' })).status).toBe(200)
    expect(calls).toEqual([
      ['milestone', 'ABC-1', 'm-1'],
      ['milestone', 'ABC-1', null],
      ['refresh', 'ABC'],
    ])
  })

  it("passes the rail's folders with the queue, a blank name as none", async () => {
    await post('/api/chain/queue', { order: ['XYZ', 'OPS'], folders: [{ id: 'f1', name: '  ', projects: ['XYZ', 'OPS'] }] })
    expect(calls).toEqual([['requeue', ['XYZ', 'OPS'], [{ id: 'f1', name: null, projects: ['XYZ', 'OPS'] }]]])
  })

  it('answers 400 with the reason for a refused or malformed command', async () => {
    const refused = await post('/api/chain/start', { project: 'QQQ' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual(refusal('QQQ is not a configured project'))

    expect((await post('/api/chain/start', {})).status).toBe(400)
    expect((await post('/api/chain/order', { project: 'ABC', order: [1] })).status).toBe(400)
    expect((await post('/api/chain/queue', { order: 'XYZ' })).status).toBe(400)
    expect((await post('/api/chain/queue', { order: ['XYZ'], folders: [{ id: 'f1', projects: 'XYZ' }] })).status).toBe(400)
    expect((await post('/api/chain/skip', { project: 'ABC' })).status).toBe(400)
    expect((await post('/api/chain/unattended', { on: 'yes' })).status).toBe(400)
    expect((await fetch(base + '/api/chain/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status).toBe(400)
    expect((await post('/api/chain/nope')).status).toBe(404)
    expect(calls).toEqual([])
  })

  it('discovers and registers a CLI account only through explicit commands', async () => {
    expect((await post('/api/account/discover', { agent: 'codex' })).status).toBe(200)
    expect((await post('/api/account/global', { agent: 'codex' })).status).toBe(200)
    expect((await post('/api/account/discoverAll')).status).toBe(200)
    expect(calls).toEqual([['discoverGlobal', 'codex'], ['useGlobal', 'codex'], ['discoverGlobals']])
    for (const path of ['/api/account/discover', '/api/account/global']) {
      for (const body of [{}, { agent: 1 }]) expect((await post(path, body)).status).toBe(400)
    }
  })

  it('drives the Claude sign-in through POST commands', async () => {
    const response = await post('/api/account/add')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, state: expect.any(Number) })

    await post('/api/account/code', { code: 'abc#def' })
    await post('/api/account/cancel')
    await post('/api/account/renew', { account: 'work' })
    expect(calls).toEqual([['add', 'claude'], ['code', 'abc#def'], ['cancel'], ['renew', 'work']])

    const again = await post('/api/account/add', { agent: 'codex' })
    expect(again.status).toBe(400)
    expect(await again.json()).toEqual(refusal('claude: a sign-in is already running'))
    expect((await post('/api/account/code', {})).status).toBe(400)
    expect((await post('/api/account/code', { code: '  ' })).status).toBe(400)
    expect((await post('/api/account/renew', {})).status).toBe(400)
    expect((await post('/api/account/nope')).status).toBe(404)

    await post('/api/account/renew', { account: 'work', method: 'copilot' })
    expect(calls.at(-1)).toEqual(['renew', 'work', 'copilot'])
  })

  it('drives the packages through POST commands, a project optional where the change may be for every project', async () => {
    await post('/api/packages/install', { name: 'huly@even-keel' })
    await post('/api/packages/update', { name: 'huly@even-keel' })
    await post('/api/packages/remove', { name: 'db' })
    await post('/api/packages/plugin', { plugin: 'huly', marketplace: 'even-keel', project: 'ABC' })
    await post('/api/packages/server', { name: 'db', server: { command: 'db-mcp' }, project: 'ABC' })
    await post('/api/packages/server', { name: 'web', server: { url: 'https://mcp.example.com' } })
    await post('/api/packages/import', { project: 'ABC' })
    await post('/api/packages/project', { project: 'ABC', name: 'db', choice: 'off' })
    await post('/api/packages/project', { project: 'ABC', name: 'db', choice: null })
    await post('/api/packages/default', { name: 'db', on: true })
    await post('/api/packages/setting', { name: 'huly@even-keel', key: 'TOOLSETS', value: 'issues', project: 'ABC' })
    await post('/api/packages/setting', { name: 'huly@even-keel', key: 'TOOLSETS', value: null })
    await post('/api/packages/key', { name: 'GITHUB_TOKEN', value: 'token-1' })
    expect(calls).toEqual([
      ['install', 'huly@even-keel'],
      ['update', 'huly@even-keel'],
      ['removePackage', 'db'],
      ['addPlugin', 'huly', 'even-keel', 'ABC'],
      ['addServer', 'db', { command: 'db-mcp' }, 'ABC'],
      ['addServer', 'web', { url: 'https://mcp.example.com' }, undefined],
      ['import', 'ABC'],
      ['choose', 'ABC', 'db', 'off'],
      ['choose', 'ABC', 'db', null],
      ['default', 'db', true],
      ['setting', 'huly@even-keel', 'TOOLSETS', 'issues', 'ABC'],
      ['setting', 'huly@even-keel', 'TOOLSETS', null, undefined],
      ['key', 'GITHUB_TOKEN', 'token-1'],
    ])
  })

  it('refuses a packages command of a wrong shape', async () => {
    expect((await post('/api/packages/install', {})).status).toBe(400)
    expect((await post('/api/packages/server', { name: 'db', server: 'db-mcp' })).status).toBe(400)
    expect((await post('/api/packages/project', { project: 'ABC', name: 'db', choice: 'maybe' })).status).toBe(400)
    expect((await post('/api/packages/default', { name: 'db' })).status).toBe(400)
    expect((await post('/api/packages/setting', { name: 'db', key: 'A', value: 1 })).status).toBe(400)
    expect((await post('/api/packages/key', { name: 'GITHUB_TOKEN' })).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('writes and removes one credential at a time, and answers without its value', async () => {
    const written = await post('/api/secrets/set', { name: 'HULY_PASSWORD', value: 'hunter2-secret' })
    expect(await written.text()).not.toContain('hunter2')
    await post('/api/secrets/remove', { name: 'HULY_PASSWORD' })
    expect(calls).toEqual([
      ['secretSet', 'HULY_PASSWORD', 'hunter2-secret'],
      ['secretRemove', 'HULY_PASSWORD'],
    ])
    expect((await post('/api/secrets/set', { name: 'HULY_PASSWORD' })).status).toBe(400)
    expect((await post('/api/secrets/remove', {})).status).toBe(400)
  })

  it("answers a session's secret request and edits the project's kept secrets without echoing a value", async () => {
    expect(await (await post('/api/secret/give', { id: 'r1', values: { photos: 'photo-key-secret', login: '' }, forProject: true })).text()).not.toContain('photo-key-secret')
    await post('/api/secret/decline', { id: 'r2' })
    expect(await (await post('/api/secret/replace', { project: 'ABC', name: 'photos', value: 'new-secret' })).text()).not.toContain('new-secret')
    await post('/api/secret/unbind', { project: 'ABC', name: 'photos', origin: 'https://photos.example.com' })
    await post('/api/secret/remove', { project: 'ABC', name: 'photos' })
    expect(calls).toEqual([
      ['askedGive', 'r1', { photos: 'photo-key-secret' }, true],
      ['askedDecline', 'r2'],
      ['askedReplace', 'ABC', 'photos', 'new-secret'],
      ['askedUnbind', 'ABC', 'photos', 'https://photos.example.com'],
      ['askedRemove', 'ABC', 'photos'],
    ])
    expect((await post('/api/secret/unbind', { project: 'ABC', name: 'photos' })).status).toBe(400)
    expect((await post('/api/secret/give', { id: 'r1' })).status).toBe(400)
    expect((await post('/api/secret/give', { id: 'r1', values: { photos: 5 } })).status).toBe(400)
    expect((await post('/api/secret/remove', { project: 'ABC' })).status).toBe(400)
  })

  it("answers what a session's browser waits for, by one of the three answers (BTN-2209)", async () => {
    for (const answer of ['once', 'project', 'deny']) expect((await post('/api/consent/answer', { id: 'c1', answer })).status).toBe(200)
    expect(calls).toEqual([['consent', 'c1', 'once'], ['consent', 'c1', 'project'], ['consent', 'c1', 'deny']])
    expect((await post('/api/consent/answer', { id: 'c1', answer: 'always' })).status).toBe(400)
    expect((await post('/api/consent/answer', { answer: 'once' })).status).toBe(400)
    expect(calls).toHaveLength(3)
  })

  it("takes a card's site into the project's own and off them again (BTN-2448)", async () => {
    expect((await post('/api/consent/ownSite', { id: 'c1' })).status).toBe(200)
    expect((await post('/api/consent/askAgain', { project: 'ABC', site: 'example.com:8443' })).status).toBe(200)
    expect(calls).toEqual([['consentOwn', 'c1'], ['consentAskAgain', 'ABC', 'example.com:8443']])
    expect((await post('/api/consent/ownSite', {})).status).toBe(400)
    expect((await post('/api/consent/askAgain', { project: 'ABC' })).status).toBe(400)
    expect((await post('/api/consent/askAgain', { site: 'example.com' })).status).toBe(400)
    expect(calls).toHaveLength(2)
  })

  it('writes several credentials at once, null removing one', async () => {
    await post('/api/secrets/update', { values: { TALLY_LLM_URL: 'https://llm.example.com', TALLY_LLM_MODEL: null } })
    expect(calls).toEqual([['secretUpdate', { TALLY_LLM_URL: 'https://llm.example.com', TALLY_LLM_MODEL: null }]])
    expect((await post('/api/secrets/update', {})).status).toBe(400)
    expect((await post('/api/secrets/update', { values: { TALLY_LLM_URL: 1 } })).status).toBe(400)
  })

  it('sets where the stats go, with the fields of the own Postgres or without', async () => {
    const server = { host: 'db.example.com', port: '', name: 'tally', readerPassword: 'read-secret', writerPassword: '' }
    expect(await (await post('/api/stats/tally', { mode: 'server', server })).text()).not.toContain('read-secret')
    await post('/api/stats/tally', { mode: 'off' })
    await post('/api/stats/tally', { mode: 'server' })
    expect(calls).toEqual([
      ['tally', 'server', server],
      ['tally', 'off', null],
      ['tally', 'server', null],
    ])
    expect((await post('/api/stats/tally', { mode: 'everywhere' })).status).toBe(400)
    expect((await post('/api/stats/tally', { mode: 'server', server: { host: 'db.example.com' } })).status).toBe(400)
  })

  it('adds an account of the agent the page asks for', async () => {
    await post('/api/account/add', { agent: 'codex' })
    expect(calls).toEqual([['add', 'codex']])
    expect((await post('/api/account/add', { agent: 7 })).status).toBe(400)
  })

  it('adds an API account by a key, the name optional', async () => {
    expect((await post('/api/account/api', { name: 'work', key: 'sk-ant-fake' })).status).toBe(200)
    expect((await post('/api/account/api', { key: 'sk-ant-fake' })).status).toBe(200)
    expect((await post('/api/account/api', { name: 'work' })).status).toBe(400)
    expect((await post('/api/account/api', { name: 'openai', key: 'sk-proj-fake', agent: 'codex' })).status).toBe(200)
    expect((await post('/api/account/api', { key: 'sk-proj-fake', agent: 7 })).status).toBe(400)
    expect(calls).toStrictEqual([
      ['api', 'work', 'sk-ant-fake', 'claude'],
      ['api', '', 'sk-ant-fake', 'claude'],
      ['api', 'openai', 'sk-proj-fake', 'codex'],
    ])
    expect((await post('/api/account/transport', { account: 'work', transport: 'sdk' })).status).toBe(404)
    expect((await post('/api/nope/start')).status).toBe(404)
  })

  it('switches and removes accounts, waiting for a removal to finish', async () => {
    expect((await post('/api/account/switch', { account: 'work' })).status).toBe(200)
    expect((await post('/api/account/remove', { account: 'old' })).status).toBe(200)
    expect(calls).toEqual([
      ['switch', 'work'],
      ['remove', 'old'],
    ])
    const refused = await post('/api/account/remove', { account: 'global' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual(refusal('claude: the global account lives in ~/.claude and is not removed from here'))
    expect((await post('/api/account/switch', { account: '' })).status).toBe(400)
  })

  it('serves the transcript summary of any session by its id', async () => {
    const found = await fetch(base + '/api/sessions/0a1b2c3d')
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ sessionId: '0a1b2c3d' })
    expect((await fetch(base + '/api/sessions/ffffffff')).status).toBe(404)
    const refused = await fetch(base + '/api/sessions/bad')
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual(refusal('sessions: bad is not a session id'))
  })

  it('serves the whole transcript of any session by its id', async () => {
    const found = await fetch(base + '/api/sessions/0a1b2c3d/transcript')
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual([
      { kind: 'prompt', text: 'ABC-1' },
      { kind: 'text', text: 'On it.' },
    ])
    expect(await (await fetch(base + '/api/sessions/0a1b2c3d/transcript?after=1')).json()).toEqual([{ kind: 'text', text: 'On it.' }])
    expect(await (await fetch(base + '/api/sessions/0a1b2c3d/transcript?after=junk')).json()).toHaveLength(2)
    expect((await fetch(base + '/api/sessions/ffffffff/transcript')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/bad/transcript')).status).toBe(400)
  })

  it("serves a call's arguments and output, its end unless all are asked for", async () => {
    const io = await fetch(base + '/api/sessions/0a1b2c3d/calls/toolu_1?subject=b.ts')
    expect(io.status).toBe(200)
    expect(await io.json()).toEqual({ input: { file_path: 'b.ts' }, output: 'its end', outputSize: 9 })
    expect(await (await fetch(base + '/api/sessions/0a1b2c3d/calls/toolu_1?all=1')).json()).toEqual({ input: { file_path: 'a.ts' }, output: 'all of it' })
    expect(await (await fetch(base + '/api/sessions/0a1b2c3d/calls/toolu_1?start=1')).json()).toMatchObject({ output: 'its start', outputStart: true })
    expect((await fetch(base + '/api/sessions/0a1b2c3d/calls/toolu_2')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/bad/calls/toolu_1')).status).toBe(400)
  })

  it('serves a picture of a tool result and a file the user sent, by the session', async () => {
    const image = await fetch(base + '/api/sessions/0a1b2c3d/images/toolu_1/0')
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(await image.text()).toBe('PNG!')
    expect((await fetch(base + '/api/sessions/0a1b2c3d/images/toolu_1/1')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/0a1b2c3d/images/toolu_1/x')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/bad/images/toolu_1/0')).status).toBe(400)

    const file = await fetch(base + '/api/sessions/0a1b2c3d/files/order%201.png')
    expect(file.status).toBe(200)
    expect(await file.text()).toBe('PNG!')
    expect((await fetch(base + '/api/sessions/0a1b2c3d/files/other.png')).status).toBe(404)
  })

  it('answers a Range of a sent video with 206 and the piece asked for, so Safari plays it and Chrome seeks it', async () => {
    const whole = await fetch(base + '/api/sessions/0a1b2c3d/files/clip.mp4')
    expect(whole.status).toBe(200)
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(await whole.text()).toBe('0123456789')

    const piece = (range: string) => fetch(base + '/api/sessions/0a1b2c3d/files/clip.mp4', { headers: { range } })
    const first = await piece('bytes=0-1')
    expect(first.status).toBe(206)
    expect(first.headers.get('content-range')).toBe('bytes 0-1/10')
    expect(first.headers.get('content-length')).toBe('2')
    expect(first.headers.get('content-type')).toBe('video/mp4')
    expect(await first.text()).toBe('01')
    const across = await piece('bytes=3-6')
    expect(across.headers.get('content-range')).toBe('bytes 3-6/10')
    expect(await across.text()).toBe('3456')
    expect(await (await piece('bytes=7-')).text()).toBe('789')
    expect(await (await piece('bytes=-2')).text()).toBe('89')
    expect((await piece('bytes=8-99')).headers.get('content-range')).toBe('bytes 8-9/10')

    const beyond = await piece('bytes=10-')
    expect(beyond.status).toBe(416)
    expect(beyond.headers.get('content-range')).toBe('bytes */10')
    await beyond.arrayBuffer()
    const several = await piece('bytes=0-1,4-5')
    expect(several.status).toBe(200)
    expect(await several.text()).toBe('0123456789')
  })

  it('reads a range of a machine\'s large file alone, without its whole body (EKR-230)', async () => {
    const piece = await fetch(base + '/api/sessions/0a1b2c3d/files/far.mp4', { headers: { range: 'bytes=3-6' } })
    expect(piece.status).toBe(206)
    expect(piece.headers.get('content-range')).toBe('bytes 3-6/10')
    expect(await piece.text()).toBe('3456')
  })

  it('serves a file the session sent the user, by its call', async () => {
    const shared = await fetch(base + '/api/sessions/0a1b2c3d/shared/toolu_2/0')
    expect(shared.status).toBe(200)
    expect(shared.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(await shared.text()).toBe('# Audit')
    expect((await fetch(base + '/api/sessions/0a1b2c3d/shared/toolu_2/1')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/0a1b2c3d/shared/toolu_1/0')).status).toBe(404)
    expect((await fetch(base + '/api/sessions/bad/shared/toolu_2/0')).status).toBe(400)
  })

  it('serves the Tally history, a period and a task', async () => {
    const history = await fetch(base + '/api/stats/history?scope=chain&account=work&tz=Europe/Berlin')
    expect(await history.json()).toEqual({ state: 'off', reason: 'history chain work Europe/Berlin' })
    const period = await fetch(base + '/api/stats/period?from=2026-09-04&to=2026-10-03&projects=ABC,Example')
    expect(await period.json()).toEqual({ state: 'off', reason: 'period 2026-09-04 2026-10-03 ABC+Example' })
    const task = await fetch(base + '/api/stats/task/ABC-12')
    expect(await task.json()).toEqual({ state: 'error', error: 'task ABC-12' })
    expect((await fetch(base + '/api/stats/ABC')).status).toBe(404)
  })

  it("serves today's spend per account in the page's time zone", async () => {
    const spend = await fetch(base + '/api/stats/spend?tz=Europe/Berlin')
    expect(await spend.json()).toEqual({ state: 'off', reason: 'spend Europe/Berlin' })
    expect((await fetch(base + '/api/stats/spend?tz=x%27;drop')).status).toBe(400)
  })

  it('serves the tokens per account of today and of 30 days in the page\'s time zone', async () => {
    const tokens = await fetch(base + '/api/stats/tokens?tz=Europe/Berlin')
    expect(await tokens.json()).toEqual({ state: 'off', reason: 'tokens Europe/Berlin' })
    expect((await fetch(base + '/api/stats/tokens?tz=x%27;drop')).status).toBe(400)
  })

  it('serves the estimate calibration of any project key, for a task or for a new one', async () => {
    const forTask = await fetch(base + '/api/projects/XYZ/calibration?task=XYZ-4')
    expect(await forTask.json()).toEqual({ state: 'off', reason: 'calibration XYZ XYZ-4' })
    const fresh = await fetch(base + '/api/projects/ABC/calibration')
    expect(await fresh.json()).toEqual({ state: 'off', reason: 'calibration ABC none' })
    expect((await fetch(base + '/api/projects/ABC/calibration?task=4')).status).toBe(400)
    expect((await fetch(base + '/api/projects/a-b/calibration')).status).toBe(404)
  })

  it('serves the checkpoint threshold of a chain session to the hook, and of the projects to the page', async () => {
    const known = await fetch(base + '/api/sessions/0a1b2c3d/checkpoint')
    expect(await known.json()).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 2, first: 180_000, source: 'spent', late: 212_000, hard: 237_000, spent: 5_200_000, spentLimit: 8_000_000, spentFloor: 150_000 })
    expect((await fetch(base + '/api/sessions/manual/checkpoint')).status).toBe(404)
    const page = await fetch(base + '/api/stats/checkpoints')
    expect(await page.json()).toEqual({ state: 'off', reason: 'checkpoints' })
  })

  it('serves what is inside a row of a finding, and refuses one that names no row (BTN-2524)', async () => {
    const inside = (search: string) => fetch(base + `/api/stats/leaks/inside?project=abc&from=2026-11-01&to=2026-11-30&${search}`)
    const heavy = { finding: 'heavy', name: 'Bash', what: 'npm test -- "a & b"' }
    expect(await (await inside(new URLSearchParams(heavy).toString())).json()).toEqual({ state: 'off', reason: `inside abc 2026-11-01 2026-11-30 ${JSON.stringify(heavy)}` })
    expect(await (await inside('finding=ramp&session=s-1')).json()).toMatchObject({ reason: expect.stringContaining('{"finding":"ramp","session":"s-1"}') })
    expect(await (await inside('finding=reread&path=src%2Fa.ts')).json()).toMatchObject({ reason: expect.stringContaining('{"finding":"reread","path":"src/a.ts"}') })
    const refused = await Promise.all(['', 'finding=loops', 'finding=ramp', 'finding=reread&path=', 'finding=heavy&what=x'].map(inside))
    expect(refused.map((answer) => answer.status)).toEqual([400, 400, 400, 400, 400])
  })

  it('serves the rule marks, a diff and a before and after comparison', async () => {
    const rules = await fetch(base + '/api/stats/rules?projects=ABC&kinds=skill,memory')
    expect(await rules.json()).toEqual({ state: 'off', reason: 'rules ABC skill+memory' })
    const id = 'f'.repeat(40)
    const diff = await fetch(base + `/api/stats/rules/diff?changes=${id},${id}`)
    expect(await diff.json()).toEqual({ state: 'off', reason: 'diff 2' })
    const compare = await fetch(base + '/api/stats/rules/compare?before=2026-09-10T10:00:00Z&after=2026-09-11T10:00:00Z&days=3')
    expect(await compare.json()).toEqual({ state: 'off', reason: 'compare 2026-09-10T10:00:00.000Z 2026-09-11T10:00:00.000Z 3' })
    expect((await fetch(base + '/api/stats/rules?kinds=prompt')).status).toBe(400)
    expect((await fetch(base + '/api/stats/rules/diff?changes=x')).status).toBe(400)
    expect((await fetch(base + '/api/stats/rules/compare?before=2026-09-10')).status).toBe(400)
  })

  it('refuses a malformed statistics request', async () => {
    const backwards = await fetch(base + '/api/stats/period?from=2026-10-03&to=2026-09-04')
    expect(backwards.status).toBe(400)
    expect(await backwards.json()).toEqual(refusal('from must not be after to'))
    expect((await fetch(base + '/api/stats/period?from=2026-02-30&to=2026-03-01')).status).toBe(400)
    expect((await fetch(base + '/api/stats/history?tz=Europe/Berlin%27;drop')).status).toBe(400)
    expect((await fetch(base + '/api/stats/task/abc')).status).toBe(400)
  })

  it('serves the launch journal', async () => {
    const response = await fetch(base + '/api/launches')
    expect(await response.json()).toEqual([{ task: 'ABC-1' }])
  })

  it('serves a project\'s badge preview as SVG, dark unless light is asked, and 404 for an unknown project', async () => {
    const dark = await fetch(base + '/api/projects/p%201/badge.svg')
    expect(dark.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8')
    expect(await dark.text()).toBe('<svg data-theme="dark"/>')
    expect(await (await fetch(base + '/api/projects/p%201/badge.svg?theme=light')).text()).toBe('<svg data-theme="light"/>')
    expect(await (await fetch(base + '/api/projects/p%201/badge.svg?theme=pink')).text()).toBe('<svg data-theme="dark"/>')
    expect(await (await fetch(base + '/api/projects/p%201/badge.svg?theme=light&still=1')).text()).toBe('<svg data-theme="light" data-still=""/>')
    expect((await fetch(base + '/api/projects/nope/badge.svg')).status).toBe(404)
  })
})
