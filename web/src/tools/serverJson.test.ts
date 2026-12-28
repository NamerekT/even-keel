import { describe, expect, it } from 'vitest'
import { filledEntry, parseServers, serverBlock, type PastedServer } from './serverJson.js'

const HTTP = { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${API_TOKEN}' } }
const STDIO = { command: 'npx', args: ['-y', '@example/db-mcp@1'], env: { DB_URL: 'postgres://db.example.com/app' } }

function servers(value: unknown): PastedServer[] {
  const found = parseServers(typeof value === 'string' ? value : JSON.stringify(value))
  if (found.kind !== 'servers') throw new Error(`no servers: ${found.kind}`)
  return found.servers
}

const one = (value: unknown) => servers(value)[0]!

describe('parseServers', () => {
  it.each([
    ['mcpServers', { mcpServers: { docs: HTTP } }],
    ['servers', { servers: { docs: HTTP } }],
    ['names without a wrapper', { docs: HTTP }],
  ])('reads %s', (_, json) => {
    expect(servers(json)).toEqual([expect.objectContaining({ name: 'docs', transport: 'http', target: HTTP.url, pairs: 'Authorization: Bearer ${API_TOKEN}', usable: true })])
    expect(one(json).entry).toEqual({ type: 'http', ...HTTP })
  })

  it('reads one server without a name', () => {
    expect(one(STDIO)).toMatchObject({ name: '', transport: 'stdio', target: 'npx -y @example/db-mcp@1', pairs: 'DB_URL=postgres://db.example.com/app' })
    expect(one(STDIO).entry).toEqual(STDIO)
    expect(one({ url: HTTP.url })).toMatchObject({ name: '', transport: 'http', pairs: '' })
  })

  it('reads several servers, of an address and of a command', () => {
    expect(servers({ mcpServers: { docs: HTTP, db: STDIO } }).map((each) => [each.name, each.transport])).toEqual([['docs', 'http'], ['db', 'stdio']])
  })

  it('takes a server named servers for a name, not for a wrapper', () => {
    expect(one({ servers: STDIO })).toMatchObject({ name: 'servers', usable: true })
  })

  it('quotes an argument with spaces in the command line and keeps the arguments as they were', () => {
    const json = { command: 'C:\\Program Files\\db\\db.exe', args: ['--root', '/srv/my files', 'say "hi" now', '', 8080] }
    expect(one(json).target).toBe('"C:\\Program Files\\db\\db.exe" --root "/srv/my files" \'say "hi" now\' "" 8080')
    expect(one(json).entry).toEqual({ command: json.command, args: ['--root', '/srv/my files', 'say "hi" now', '', '8080'] })
  })

  it('keeps cwd and timeout, and names the fields it does not take', () => {
    const found = one({ mcpServers: { db: { ...STDIO, cwd: '/srv/db', timeout: 60000, disabled: true, autoApprove: [] } }, inputs: [] })
    expect(found.entry).toEqual({ ...STDIO, cwd: '/srv/db', timeout: 60000 })
    expect(found.aside).toEqual(['cwd', 'timeout'])
    expect(found.ignored).toEqual(['disabled', 'autoApprove', 'inputs'])
  })

  it('names what does not apply to the kind of server', () => {
    expect(one({ ...STDIO, headers: { 'X-Team': 'core' }, timeout: '10' }).ignored).toEqual(['headers', 'timeout'])
    expect(one({ ...HTTP, type: 'sse', env: { A: '1' }, cwd: '/srv' }).ignored).toEqual(['type', 'env', 'cwd'])
    expect(one({ ...HTTP, type: 'streamable-http' }).ignored).toEqual([])
    expect(one({ ...STDIO, type: 'stdio' }).ignored).toEqual([])
  })

  it('takes numbers for text in the environment and names a value that is no text', () => {
    const found = one({ command: 'db', env: { PORT: 5432, DEBUG: false, EXTRA: { a: 1 } } })
    expect(found.pairs).toBe('PORT=5432\nDEBUG=false')
    expect(found.ignored).toEqual(['env.EXTRA'])
  })

  it('saves a value that does not fit a line without a field for it', () => {
    const found = one({ command: 'db', env: { CERT: 'line one\nline two', 'dotted.name': 'x', PLAIN: 'y' } })
    expect(found.pairs).toBe('PLAIN=y')
    expect(found.aside).toEqual(['env.CERT', 'env.dotted.name'])
    expect(found.entry).toEqual({ command: 'db', args: [], env: { CERT: 'line one\nline two', 'dotted.name': 'x', PLAIN: 'y' } })
  })

  it('reads comments and trailing commas, and leaves the text in quotes alone', () => {
    const text = `{
      // the docs server
      "mcpServers": {
        "docs": { "url": "https://mcp.example.com/mcp?a=//b,}", /* no key */ },
      },
    }`
    expect(one(text).target).toBe('https://mcp.example.com/mcp?a=//b,}')
  })

  it('says a server with neither an address nor a command cannot be added', () => {
    const found = servers({ mcpServers: { docs: HTTP, broken: { args: [] }, socket: { url: 'ws://example.com' }, text: 'x' } })
    expect(found.map((each) => [each.name, each.usable])).toEqual([['docs', true], ['broken', false], ['socket', false], ['text', false]])
  })

  it('is empty for no text', () => {
    expect(parseServers('  \n ')).toEqual({ kind: 'empty' })
  })

  it('says what is not JSON, with the line and without the text', () => {
    const found = parseServers('{\n  "docs": { "env": { "API_TOKEN": "fake-token-123" }\n  "url": 1 }\n}')
    expect(found).toEqual({ kind: 'notJson', line: 3 })
    expect(parseServers('npx -y fake-token-123')).toEqual({ kind: 'notJson', line: null })
  })

  it.each(['[]', '12', 'null', '{}', '{"mcpServers": {}}', '{"version": "1"}'])('finds no servers in %s', (text) => {
    expect(parseServers(text)).toEqual({ kind: 'noServers' })
  })
})

describe('serverBlock', () => {
  const taken = new Set(['docs'])

  it('says why a server of a list cannot be added', () => {
    const [docs, spaced, broken, db] = servers({ docs: HTTP, 'my db': STDIO, broken: {}, db: STDIO })
    expect([docs!, spaced!, broken!, db!].map((each) => serverBlock(each, taken))).toEqual(['exists', 'badName', 'noTarget', null])
  })
})

describe('filledEntry', () => {
  const pasted = one({ command: 'db', args: ['say "it\'s" now'], cwd: '/srv/db', timeout: 5000, env: { CERT: 'a\nb', MODE: 'fast' } })

  it('saves the pasted arguments while the command line is left as filled', () => {
    expect(filledEntry(pasted.transport, pasted.target, pasted.pairs, pasted)).toEqual({ command: 'db', args: ['say "it\'s" now'], cwd: '/srv/db', timeout: 5000, env: { CERT: 'a\nb', MODE: 'fast' } })
  })

  it('takes what the person changed', () => {
    expect(filledEntry('stdio', 'db --slow', 'MODE=slow', pasted)).toEqual({ command: 'db', args: ['--slow'], cwd: '/srv/db', timeout: 5000, env: { CERT: 'a\nb', MODE: 'slow' } })
  })

  it('drops what was pasted once the kind of connection is changed', () => {
    expect(filledEntry('http', 'https://mcp.example.com', '', pasted)).toEqual({ type: 'http', url: 'https://mcp.example.com' })
  })

  it('gives nothing while a field is wrong, and the typed entry with nothing pasted', () => {
    expect(filledEntry('stdio', pasted.target, 'MODE', pasted)).toBeNull()
    expect(filledEntry('stdio', 'db', '', null)).toEqual({ command: 'db', args: [] })
  })
})
