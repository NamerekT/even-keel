import { describe, expect, it } from 'vitest'
import { mcpArgs } from './mcp.js'

describe('mcpArgs', () => {
  it('declares each gateway server by its url, a plugin one under the name Claude Code gives it', () => {
    const servers = [
      { name: 'huly', plugin: 'huly', url: 'http://127.0.0.1:4748/mcp/p/huly%40even-keel@a/huly' },
      { name: 'strata', plugin: null, url: 'http://127.0.0.1:4748/mcp/p/strata@b/strata' },
    ]
    expect(mcpArgs(servers)).toEqual([
      '-c',
      'mcp_servers.plugin_huly_huly.url="http://127.0.0.1:4748/mcp/p/huly%40even-keel@a/huly"',
      '-c',
      'mcp_servers.strata.url="http://127.0.0.1:4748/mcp/p/strata@b/strata"',
    ])
    expect(mcpArgs([])).toEqual([])
  })

  it("gives a server with its own call timeout Codex's tool_timeout_sec, rounded up to whole seconds (BTN-2154)", () => {
    const servers = [{ name: 'secrets', plugin: 'secrets', url: 'http://127.0.0.1:4748/mcp/p/secrets@a/secrets', timeout: 720_500 }]
    expect(mcpArgs(servers)).toEqual([
      '-c',
      'mcp_servers.plugin_secrets_secrets.url="http://127.0.0.1:4748/mcp/p/secrets@a/secrets"',
      '-c',
      'mcp_servers.plugin_secrets_secrets.tool_timeout_sec=721',
    ])
  })
})
