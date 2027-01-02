import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MCP_TIMEOUT_MS } from '../link/machine-transport.js'
import { RELAY_TIMEOUT_MS } from '../service/hub-mcp.js'
import { SecretsMcp } from './mcp.js'
import { outcomeText } from './outcome.js'
import { SECRET_WAIT_MS, SecretRequests, type SecretCaller, type SecretRequestsDeps } from './requests.js'
import type { KeptSecretView } from './store.js'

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
    available: () => [],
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
    expect(await call).toEqual([{ name: 'photos-api-key', outcome: 'given', scope: 'chat' }])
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
    expect(await r.ask(chat, login)).toEqual([{ name: 'mail-login', outcome: 'given', scope: 'chat' }, { name: 'mail-password', outcome: 'declined' }])
  })

  it('declines every field of a card at once', async () => {
    const { requests: r, kept } = requests()
    await r.ask(chat, login)
    r.decline(r.cards()[0]!.id)
    expect(await r.ask(chat, login)).toEqual([{ name: 'mail-login', outcome: 'declined' }, { name: 'mail-password', outcome: 'declined' }])
    expect(kept).toEqual([])
  })
})

const held = (name: string, over: Partial<KeptSecretView> = {}): KeptSecretView => ({ name, scope: 'project', owner: null, createdAt: '2026-12-10T08:00:00.000Z', ...over })

describe('SecretRequests with secrets kept already (BTN-2190)', () => {
  const photos = held('photos-api-key', { service: 'photos.example.com' })
  const keptRow = { name: 'photos-api-key', outcome: 'kept', scope: 'project' }

  it('answers a kept name at once, without a card, also while the chain runs unattended', async () => {
    const { requests: r, deps } = requests({ available: () => [photos], unattended: () => true })
    expect(await r.ask(chat, ask)).toEqual([keptRow])
    expect(await r.ask(task, ask)).toEqual([keptRow])
    expect(await r.ask(task, { ...ask, again: 'new' })).toEqual([keptRow])
    expect(r.cards()).toEqual([])
    expect(deps.changed).not.toHaveBeenCalled()
  })

  it('asks for a kept one again only to replace it, the switch on when it is the project\'s; the repeat takes the answer whatever its mark', async () => {
    let available = [photos]
    const { requests: r } = requests({ available: () => available })
    expect(await r.ask(chat, { ...ask, again: 'replace' })).toEqual(one('photos-api-key', 'waiting'))
    expect(r.cards()).toHaveLength(1)
    expect(r.cards()[0]).toMatchObject({ forProject: true })
    expect(r.cards()[0]).not.toHaveProperty('again')
    expect(await r.ask(chat, ask)).toEqual(one('photos-api-key', 'waiting'))
    await r.give(r.cards()[0]!.id, { 'photos-api-key': 'v' }, true)
    expect(await r.ask(chat, { ...ask, again: 'replace' })).toEqual([{ name: 'photos-api-key', outcome: 'given', scope: 'project' }])
    expect(r.cards()).toEqual([])
    available = [held('photos-api-key', { scope: 'chat', owner: 'chat-1' })]
    await r.ask(chat, { ...ask, again: 'replace' })
    expect(r.cards()[0]).not.toHaveProperty('forProject')
  })

  it('names the kept secrets of the same service instead of a card, until the session says it needs another', async () => {
    const other = held('photos-admin', { service: 'https://Photos.example.com/admin', label: 'Admin key' })
    const { requests: r } = requests({ available: () => [other, held('mail', { service: 'mail.example.com' }), held('old'), held('bound', { service: ask.service, package: 'photos', key: 'K' })] })
    expect(await r.ask(chat, ask)).toEqual([{ name: 'photos-api-key', outcome: 'similar', similar: [other] }])
    expect(r.cards()).toEqual([])
    expect(await r.ask(chat, { ...ask, again: 'new' })).toEqual(one('photos-api-key', 'waiting'))
    expect(r.cards()).toHaveLength(1)
    // The session's own open request goes before the kept ones.
    expect(await r.ask(chat, ask)).toEqual(one('photos-api-key', 'waiting'))
  })

  it('asks in the card only for the fields not kept yet and answers for every name, on the repeat too', async () => {
    const { requests: r } = requests({ available: () => [held('mail-login', { service: login.service })] })
    const loginRow = { name: 'mail-login', outcome: 'kept', scope: 'project' }
    expect(await r.ask(chat, login)).toEqual([loginRow, { name: 'mail-password', outcome: 'waiting' }])
    expect(r.cards().map((card) => card.fields.map((field) => field.name))).toEqual([['mail-password']])
    expect(await r.ask(chat, login)).toEqual([loginRow, { name: 'mail-password', outcome: 'waiting' }])
    expect(await r.ask(chat, { ...login, fields: [login.fields[1]!] })).toEqual(one('mail-password', 'waiting'))
    expect(r.cards()).toHaveLength(1)
    await r.give(r.cards()[0]!.id, { 'mail-password': 'v' }, false)
    expect(await r.ask(chat, login)).toEqual([loginRow, { name: 'mail-password', outcome: 'given', scope: 'chat' }])
  })

  it("knows a package's key by its package and key, and never takes it for a plain secret of the name", async () => {
    const bound = held('photos', { package: 'photos@market', key: 'PHOTOS_API_KEY', service: 'photos.example.com' })
    const { requests: r } = requests({ available: () => [bound] })
    const keyAsk = { ...ask, package: 'photos@market', fields: [{ name: 'photos-api-key', mask: true, key: 'PHOTOS_API_KEY' }] }
    expect(await r.ask(chat, keyAsk)).toEqual([{ ...keptRow, as: 'photos' }])
    expect(await r.ask(chat, { ...keyAsk, fields: [{ name: 'other', mask: true, key: 'PHOTOS_SECRET' }] })).toEqual(one('other', 'waiting'))
    expect(await r.ask(chat, { ...ask, fields: [{ name: 'photos', mask: true }] })).toEqual(one('photos', 'waiting'))
    expect(r.cards()).toHaveLength(2)
  })

  it('gives an answer that came before the chain went unattended, and declines what is still open', async () => {
    let unattended = false
    const { requests: r } = requests({ unattended: () => unattended })
    await r.ask(task, ask)
    unattended = true
    expect(await r.ask(task, ask)).toEqual(one('photos-api-key', 'unattended'))
    await r.give(r.cards()[0]!.id, { 'photos-api-key': 'v' }, false)
    expect(await r.ask(task, ask)).toEqual([{ name: 'photos-api-key', outcome: 'given', scope: 'task' }])
  })
})

describe('SecretsMcp (BTN-2075)', () => {
  const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'secret_request', arguments: args } })
  const textOf = (reply: Record<string, unknown> | null) => ((reply!.result as { content: { text: string }[] }).content[0]!.text)

  it('knows the caller by its chat or task and tells the model the outcome only', async () => {
    const seen: SecretCaller[] = []
    const mcp = new SecretsMcp({ ask: async (caller) => (seen.push(caller), one('photos-api-key', 'given') as never) }, '1.0.0')
    const reply = await mcp.handle(call({ name: 'photos-api-key', why: ask.why, service: ask.service }), { project: P, task: null, chat: 'chat-1' })
    expect(textOf(reply)).toBe(outcomeText({ name: 'photos-api-key', outcome: 'given' }))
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

describe('onAnswer (BTN-2401)', () => {
  it('tells of an answer with every name asked for and whether a call was held', async () => {
    const { requests: r } = requests({ waitMs: 10_000, available: () => [{ name: 'mail-login', scope: 'project', owner: null, createdAt: '2026-01-01T00:00:00.000Z' }] })
    const told = vi.fn()
    r.onAnswer = told
    const call = r.ask(chat, login)
    await tick()
    await r.give(r.cards()[0]!.id, { 'mail-password': 'fake-value' }, false)
    expect(told).toHaveBeenCalledWith(expect.objectContaining({
      caller: chat,
      results: [{ name: 'mail-login', outcome: 'kept', scope: 'project' }, { name: 'mail-password', outcome: 'given', scope: 'chat' }],
      forPackage: false,
      held: true,
    }))
    expect(JSON.stringify(told.mock.calls)).not.toContain('fake-value')
    expect(await call).toEqual(told.mock.calls[0]![0].results)
  })

  it('keeps an answer no call was held for until one takes it or the session is told', async () => {
    const { requests: r } = requests()
    const told = vi.fn()
    r.onAnswer = told
    await r.ask(chat, ask)
    r.decline(r.cards()[0]!.id)
    const { id, held } = told.mock.calls[0]![0]
    expect([held, r.unclaimed(id)]).toEqual([false, true])
    r.taken(id)
    expect(r.unclaimed(id)).toBe(false)
    expect(await r.ask(chat, ask)).toEqual(one('photos-api-key', 'waiting'))
  })
})

describe("a package's key reaches the session's machine before the answer (BTN-2860)", () => {
  const key = { ...ask, package: 'photos', fields: [{ name: 'photos-api-key', mask: true, key: 'PHOTOS_API_KEY' }] }
  const given = [{ name: 'photos-api-key', outcome: 'given', scope: 'chat' }]

  /** A request of the key, given: the call for it, the told answers and the end of the machine's take. */
  async function givenKey(over: Partial<SecretRequestsDeps> = {}) {
    let taken = () => {}
    const reach = vi.fn(() => new Promise<void>((resolve) => (taken = resolve)))
    const { requests: r, deps } = requests({ waitMs: 10_000, reach, ...over })
    const told = vi.fn()
    r.onAnswer = told
    const answers: unknown[] = []
    const call = r.ask(chat, key).then((results) => answers.push(results))
    await tick()
    const id = r.cards()[0]!.id
    await r.give(id, { 'photos-api-key': 'v' }, false)
    await tick()
    return { r, deps, id, call, answers, told, reach, taken: () => taken() }
  }

  it('holds the answer and the late one until the machine took it; the card goes at once and takes no second answer', async () => {
    const { r, id, call, answers, told, reach, taken } = await givenKey()
    expect(reach).toHaveBeenCalledWith(expect.objectContaining({ chat: 'chat-1', package: 'photos' }))
    expect([answers, told.mock.calls]).toEqual([[], []])
    expect(r.cards()).toEqual([])
    const gone = expect.objectContaining({ notice: expect.objectContaining({ code: 'askedSecret.requestGone' }) })
    await expect(r.give(id, { 'photos-api-key': 'w' }, false)).rejects.toEqual(gone)
    expect(() => r.decline(id)).toThrow('no longer waits')
    taken()
    await call
    expect(answers).toEqual([given])
    expect(told).toHaveBeenCalledWith(expect.objectContaining({ results: given }))
  })

  it('answers after its limit a machine that does not take it, and says so in the log', async () => {
    const { deps, call, answers } = await givenKey({ reachMs: 20 })
    await call
    expect(answers).toEqual([given])
    expect(deps.log).toHaveBeenCalledWith(expect.stringContaining('has not taken'))
  })

  it('answers all the same when telling the machine fails', async () => {
    const { call, answers } = await givenKey({ reach: () => Promise.reject(new Error('offline')) })
    await call
    expect(answers).toEqual([given])
  })

  it('tells no answer of a request dropped while the machine was taking the key', async () => {
    const { r, call, told, taken } = await givenKey()
    r.drop('chat', 'chat-1')
    await call
    taken()
    await tick()
    expect(told).not.toHaveBeenCalled()
  })

  it('answers any other secret at once', async () => {
    const reach = vi.fn(async () => {})
    const { requests: r } = requests({ reach })
    await r.ask(chat, ask)
    await r.give(r.cards()[0]!.id, { 'photos-api-key': 'v' }, false)
    expect(await r.ask(chat, ask)).toEqual(given)
    expect(reach).not.toHaveBeenCalled()
  })
})

describe('the wait of a secret request (BTN-2154)', () => {
  it("is 10 minutes, and the agent's call, the hub's relay and the link each outlast it", () => {
    expect(SECRET_WAIT_MS).toBe(10 * 60_000)
    const entry = JSON.parse(readFileSync(new URL('../../plugins/secrets/.mcp.json', import.meta.url), 'utf8')).mcpServers.secrets
    for (const ceiling of [entry.timeout, RELAY_TIMEOUT_MS, MCP_TIMEOUT_MS]) expect(ceiling).toBeGreaterThanOrEqual(SECRET_WAIT_MS + 60_000)
  })
})
