import { describe, expect, it } from 'vitest'
import { isSecretsUrl, SecretsMcp } from './mcp.js'
import type { SecretAsk, SecretCaller } from './requests.js'

function server() {
  const asked: [SecretCaller, SecretAsk][] = []
  const mcp = new SecretsMcp({ ask: async (caller, ask) => (asked.push([caller, ask]), ask.fields.map(({ name }) => ({ name, outcome: 'given' as const }))) }, '1.0.0')
  const call = async (args: Record<string, unknown>, scope: { project: string | null; task: string | null; chat?: string }) => {
    const reply = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'secret_request', arguments: args } }, scope)
    const result = reply?.result as { content: { text: string }[]; isError?: boolean }
    return { text: result.content[0]!.text, error: result.isError === true }
  }
  return { asked, call }
}

const ASK = { name: 'photos-api-key', why: 'to read the album', service: 'photos.example.com' }
const ASKED = { why: ASK.why, service: ASK.service, fields: [{ name: 'photos-api-key', mask: true }] }

describe('SecretsMcp (BTN-2075)', () => {
  it("asks for a chain session by its task and a project chat's by its chat, and answers only the outcome", async () => {
    const { asked, call } = server()
    expect(await call(ASK, { project: 'p1', task: 'ABC-5' })).toEqual({ text: expect.stringContaining('gave the secret "photos-api-key"'), error: false })
    await call({ ...ASK, package: 'photos', key: 'PHOTOS_KEY' }, { project: 'p1', task: null, chat: 'chat-1' })
    expect(asked).toEqual([
      [{ project: 'p1', task: 'ABC-5', chat: null }, ASKED],
      [{ project: 'p1', task: null, chat: 'chat-1' }, { ...ASKED, package: 'photos', fields: [{ name: 'photos-api-key', mask: true, key: 'PHOTOS_KEY' }] }],
    ])
  })

  it('refuses a session Even Keel did not start and arguments it cannot show', async () => {
    const { asked, call } = server()
    expect((await call(ASK, { project: null, task: null })).error).toBe(true)
    expect((await call(ASK, { project: 'p1', task: null })).error).toBe(true)
    for (const args of [{ ...ASK, name: 'two words' }, { ...ASK, why: ' ' }, { ...ASK, service: 'x'.repeat(501) }, { ...ASK, package: 'photos' }]) {
      expect((await call(args, { project: 'p1', task: 'ABC-5' })).error).toBe(true)
    }
    expect(asked).toEqual([])
  })

  it("checks a package's key before the card: the pool's variable goes on, a refusal tells why (BTN-2076)", async () => {
    const asked: SecretAsk[] = []
    const mcp = new SecretsMcp(
      {
        ask: async (_caller, ask) => (asked.push(ask), ask.fields.map(({ name }) => ({ name, outcome: 'given' as const }))),
        packageKey: (project, pkg, key) => (project === 'p1' && pkg === 'photos' && key === 'API_KEY' ? { package: 'photos@market', key: 'PHOTOS_API_KEY' } : 'The package photos does not read the key OTHER.'),
      },
      '1.0.0',
    )
    const call = async (args: Record<string, unknown>) => {
      const reply = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'secret_request', arguments: args } }, { project: 'p1', task: 'ABC-5' })
      const result = reply?.result as { content: { text: string }[]; isError?: boolean }
      return { text: result.content[0]!.text, error: result.isError === true }
    }
    expect(await call({ ...ASK, package: 'photos', key: 'OTHER' })).toEqual({ text: 'The package photos does not read the key OTHER.', error: true })
    expect(asked).toEqual([])
    expect((await call({ ...ASK, package: 'photos', key: 'API_KEY' })).error).toBe(false)
    expect(asked).toEqual([{ ...ASKED, package: 'photos@market', fields: [{ name: 'photos-api-key', mask: true, key: 'PHOTOS_API_KEY' }] }])
  })

  it('asks for several fields in one card, each with its own mask, label and package key, and tells each outcome (BTN-2155)', async () => {
    const { asked, call } = server()
    const fields = [{ name: 'mail-login', label: 'Login', mask: false }, { name: 'mail-password' }]
    const reply = await call({ why: 'to sign in', service: 'mail.example.com', fields }, { project: 'p1', task: 'ABC-5' })
    expect(reply.text.split('\n')).toEqual([expect.stringContaining('gave the secret "mail-login"'), expect.stringContaining('gave the secret "mail-password"')])
    expect(asked[0]![1].fields).toEqual([{ name: 'mail-login', label: 'Login', mask: false }, { name: 'mail-password', mask: true }])
    await call({ ...ASK, mask: false }, { project: 'p1', task: 'ABC-5' })
    expect(asked[1]![1].fields).toEqual([{ name: 'photos-api-key', mask: false }])
  })

  it('refuses fields it cannot take: with a top-level name, repeated, empty, a bad mask, a package without a key for each', async () => {
    const { asked, call } = server()
    const base = { why: 'w', service: 's' }
    const scope = { project: 'p1', task: 'ABC-5' }
    for (const args of [
      { ...base, name: 'a', fields: [{ name: 'b' }] },
      { ...base, fields: [] },
      { ...base, fields: [{ name: 'a' }, { name: 'a' }] },
      { ...base, fields: [{ name: 'a', mask: 'no' }] },
      { ...base, fields: [{ name: 'a', key: 'K' }] },
      { ...base, package: 'p', fields: [{ name: 'a', key: 'K' }, { name: 'b' }] },
    ]) {
      expect((await call(args, scope)).error).toBe(true)
    }
    expect(asked).toEqual([])
  })

  it('knows its route only on a local address', () => {
    expect(isSecretsUrl('http://127.0.0.1:4748/secrets')).toBe(true)
    expect(isSecretsUrl('http://localhost:4748/secrets')).toBe(true)
    expect(isSecretsUrl('http://example.com/secrets')).toBe(false)
    expect(isSecretsUrl('http://127.0.0.1:4748/logbook')).toBe(false)
  })
})
