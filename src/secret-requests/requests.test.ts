import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MCP_TIMEOUT_MS } from '../link/machine-transport.js'
import { RELAY_TIMEOUT_MS } from '../service/hub-mcp.js'
import { SecretsMcp } from './mcp.js'
import { outcomeText } from './outcome.js'
import { SECRET_WAIT_MS, SecretRequests, type SecretCaller, type SecretRequestsDeps } from './requests.js'

const P = '11111111-1111-4111-8111-111111111111'
const chat: SecretCaller = { project: P, task: null, chat: 'chat-1' }
const task: SecretCaller = { project: P, task: 'ABC-7', chat: null }
const ask = { why: 'to list the albums', service: 'photos.example.com', fields: [{ name: 'photos-api-key', mask: true }] }
const login = { why: 'to sign in', service: 'mail.example.com', fields: [{ name: 'mail-login', label: 'Login', mask: false }, { name: 'mail-password', mask: true }] }
const one = (name: string, outcome: string) => [{ name, outcome }]

function requests(over: Partial<SecretRequestsDeps> = {}) {
  const kept: unknown[] = []
  const deps: SecretRequestsDeps = {
    unattended: () => false,
    keep: async (caller, field, value, scope) => void kept.push({ caller: { ...caller }, name: field.name, key: field.key, value, scope }),
    changed: vi.fn(),
    log: vi.fn(),
    waitMs: 50,
    ...over,
  }
  return { requests: new SecretRequests(deps), kept, deps }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('SecretRequests (BTN-2075)', () => {
  it('holds the call until the value is given and keeps it for the chat; the card goes', async () => {
    const { requests: r, kept, deps } = requests({ waitMs: 10_000 })
    const call = r.ask(chat, ask)
    await tick()
    const [card] = r.cards()
    expect(card).toMatchObject({ project: P, chat: 'chat-1', task: null, service: 'photos.example.com', fields: [{ name: 'photos-api-key', mask: true }] })
    await r.give(card!.id, { 'photos-api-key': 'fake-value' }, false)
    expect(await call).toEqual(one('photos-api-key', 'given'))
    expect(kept).toEqual([{ caller: expect.objectContaining({ project: P, chat: 'chat-1' }), name: 'photos-api-key', key: undefined, value: 'fake-value', scope: 'chat' }])
    expect(r.cards()).toEqual([])
    expect(JSON.stringify((deps.log as ReturnType<typeof vi.fn>).mock.calls)).not.toContain('fake-value')
  })

  it('answers "waiting" after the hold; the next call with the same name waits on the same request and takes an answer given between', async () => {
    const { requests: r } = requests()
    expect(await r.ask(task, ask)).toEqual(one('photos-api-key', 'waiting'))
    const [card] = r.cards()
    expect(await r.ask(task, ask)).toEqual(one('photos-api-key', 'waiting'))
    expect(r.cards().map((each) => each.id)).toEqual([card!.id])
    r.decline(card!.id)
    expect(await r.ask(task, ask)).toEqual(one('photos-api-key', 'declined'))
    expect(r.cards()).toEqual([])
  })

  it("keeps a task's secret for the task, or for the project when asked", async () => {
    const { requests: r, kept } = requests()
    await r.ask(task, ask)
    await r.give(r.cards()[0]!.id, { 'photos-api-key': 'v' }, true)
    expect(kept).toMatchObject([{ scope: 'project' }])
    await r.ask(task, { ...ask, fields: [{ name: 'other', mask: true }] })
    await r.give(r.cards()[0]!.id, { other: 'v' }, false)
    expect(kept).toMatchObject([{ scope: 'project' }, { scope: 'task' }])
  })

  it('gives the package key the request is for with the value (BTN-2076)', async () => {
    const { requests: r, kept } = requests()
    await r.ask(chat, { ...ask, package: 'photos', fields: [{ name: 'photos-api-key', mask: true, key: 'PHOTOS_API_KEY' }] })
    await r.give(r.cards()[0]!.id, { 'photos-api-key': 'v' }, false)
    expect(kept).toMatchObject([{ caller: { package: 'photos' }, key: 'PHOTOS_API_KEY', scope: 'chat' }])
  })

  it("declines a task's session at once while the chain runs unattended, a chat still asks", async () => {
    const { requests: r } = requests({ unattended: () => true })
    expect(await r.ask(task, ask)).toEqual(one('photos-api-key', 'unattended'))
    expect(r.cards()).toEqual([])
    expect(await r.ask(chat, ask)).toEqual(one('photos-api-key', 'waiting'))
    expect(r.cards()).toHaveLength(1)
  })

  it('refuses an answer to a request gone or answered, and an empty value', async () => {
    const { requests: r } = requests()
    await r.ask(chat, ask)
    const id = r.cards()[0]!.id
    await expect(r.give(id, { 'photos-api-key': '' }, false)).rejects.toMatchObject({ notice: { code: 'request.required' } })
    r.decline(id)
    await expect(r.give(id, { 'photos-api-key': 'v' }, false)).rejects.toMatchObject({ notice: { code: 'askedSecret.requestGone' } })
    expect(() => r.decline('nope')).toThrow()
  })

  it("drops a chat's requests when the chat is archived and wakes its call", async () => {
    const { requests: r } = requests({ waitMs: 10_000 })
    const call = r.ask(chat, ask)
    await tick()
    r.drop('chat', 'chat-1')
    expect(await call).toEqual(one('photos-api-key', 'waiting'))
    expect(r.cards()).toEqual([])
  })

  it('takes several fields in one card: each given one is kept, an empty one is declined, the repeat call waits on the same card (BTN-2155)', async () => {
    const { requests: r, kept } = requests()
    expect(await r.ask(chat, login)).toEqual([{ name: 'mail-login', outcome: 'waiting' }, { name: 'mail-password', outcome: 'waiting' }])
    expect(await r.ask(chat, { ...login, fields: [...login.fields].reverse() })).toHaveLength(2)
    expect(r.cards()).toHaveLength(1)
    expect(r.cards()[0]!.fields).toEqual(login.fields)
    const id = r.cards()[0]!.id
    await expect(r.give(id, { 'mail-login': '', other: 'x' }, false)).rejects.toMatchObject({ notice: { code: 'request.required' } })
    await r.give(id, { 'mail-login': 'me@example.com' }, false)
    expect(kept).toMatchObject([{ name: 'mail-login', value: 'me@example.com', scope: 'chat' }])
    expect(await r.ask(chat, login)).toEqual([{ name: 'mail-login', outcome: 'given' }, { name: 'mail-password', outcome: 'declined' }])
  })

  it('declines every field of a card at once', async () => {
    const { requests: r, kept } = requests()
    await r.ask(chat, login)
    r.decline(r.cards()[0]!.id)
    expect(await r.ask(chat, login)).toEqual([{ name: 'mail-login', outcome: 'declined' }, { name: 'mail-password', outcome: 'declined' }])
    expect(kept).toEqual([])
  })
})

describe('SecretsMcp (BTN-2075)', () => {
  const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'secret_request', arguments: args } })
  const textOf = (reply: Record<string, unknown> | null) => ((reply!.result as { content: { text: string }[] }).content[0]!.text)

  it('knows the caller by its chat or task and tells the model the outcome only', async () => {
    const seen: SecretCaller[] = []
    const mcp = new SecretsMcp({ ask: async (caller) => (seen.push(caller), one('photos-api-key', 'given') as never) }, '1.0.0')
    const reply = await mcp.handle(call({ name: 'photos-api-key', why: ask.why, service: ask.service }), { project: P, task: null, chat: 'chat-1' })
    expect(textOf(reply)).toBe(outcomeText('photos-api-key', 'given'))
    expect(textOf(reply)).toMatch(/^The user gave the secret "photos-api-key"\. Even Keel keeps its value; it is not shown to you\./)
    expect(seen).toEqual([{ project: P, task: null, chat: 'chat-1' }])
  })

  it('refuses a session Even Keel did not start and a bad name', async () => {
    const mcp = new SecretsMcp({ ask: async () => one('photos-api-key', 'given') as never }, '1.0.0')
    const hand = await mcp.handle(call(ask), { project: P, task: null })
    expect((hand!.result as { isError?: boolean }).isError).toBe(true)
    const bad = await mcp.handle(call({ why: ask.why, service: ask.service, name: 'has space' }), { project: P, task: 'ABC-7' })
    expect(textOf(bad)).toContain('name takes letters')
    const half = await mcp.handle(call({ why: ask.why, service: ask.service, name: 'photos-api-key', package: 'photos' }), { project: P, task: 'ABC-7' })
    expect(textOf(half)).toContain('package and key go together')
  })
})

describe('the wait of a secret request (BTN-2154)', () => {
  it("is 10 minutes, and the agent's call, the hub's relay and the link each outlast it", () => {
    expect(SECRET_WAIT_MS).toBe(10 * 60_000)
    const entry = JSON.parse(readFileSync(new URL('../../plugins/secrets/.mcp.json', import.meta.url), 'utf8')).mcpServers.secrets
    for (const ceiling of [entry.timeout, RELAY_TIMEOUT_MS, MCP_TIMEOUT_MS]) expect(ceiling).toBeGreaterThanOrEqual(SECRET_WAIT_MS + 60_000)
  })
})
