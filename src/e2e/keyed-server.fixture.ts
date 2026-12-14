import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { PROJECT_ID, type Harness } from './service.fixture.js'

/** A remote MCP server with one tool, `echo`, that answers only the bearer `token`, 401 otherwise. */
export async function keyedServer(token: string): Promise<{ http: Server; url: string }> {
  const http = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => (body += chunk.toString()))
    req.on('end', () => {
      if (req.method !== 'POST') return void res.writeHead(405).end()
      if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_token' }))
      const { id, method } = JSON.parse(body) as { id?: number; method: string }
      if (id === undefined) return void res.writeHead(202).end()
      const result = method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'example', version: '1' } }
        : method === 'tools/list'
          ? { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'pong' }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  return { http, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp` }
}

/** The package `example` of `keyedServer('token-1')` at `url` in the hub's catalog, its key set. */
export async function installExample(run: Harness, url: string): Promise<void> {
  await run.post('packages/server', { name: 'example', server: { type: 'http', url, headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } }, project: PROJECT_ID })
  await run.until(() => run.service.packages.view().packages.some((each) => each.name === 'example' && each.installed), 'the keyed server installed on the hub')
  await run.post('packages/key', { name: 'EXAMPLE_TOKEN', value: 'token-1' })
  await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the keyed server ready on the hub')
}

/** A new install of `example` on the hub, as a plugin's new version or Update brings. */
export async function updateExample(run: Harness): Promise<void> {
  const record = (run.service.packages as unknown as { file: { packages: Record<string, { server: { headers: Record<string, string> } }> } }).file.packages.example!
  record.server = { ...record.server, headers: { ...record.server.headers, 'X-Revision': '2' } }
  await run.post('packages/update', { name: 'example' })
}

/** The ids of the installs of `example` in the hub's package file, or in `file`. */
export function exampleInstalls(run: Harness, file = join(run.dir, 'data', 'state', 'packages.json')): string[] {
  return (JSON.parse(readFileSync(file, 'utf8')) as { packages: Record<string, { installs: { id: string }[] }> }).packages.example!.installs.map((each) => each.id)
}
