import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packageServerName } from './aside.js'
import { besideConfigured, configuredServers, mcpArgs, ServerNameTaken } from './mcp.js'

describe('configuredServers', () => {
  it('names the servers of a config/read answer, each with the file its entry is in (BTN-2767)', () => {
    const user = { name: { type: 'user', file: '/home/demo/.codex/config.toml' } }
    const project = { name: { type: 'project', dotCodexFolder: '/work/demo/.codex' } }
    const answer = {
      config: { mcp_servers: { linear: { command: 'linear-mcp' }, github: { enabled: false }, notes: {} } },
      origins: { 'mcp_servers.linear.command': user, 'mcp_servers.github.enabled': project },
    }
    expect([...configuredServers(answer)]).toEqual([
      ['linear', '/home/demo/.codex/config.toml'],
      ['github', join('/work/demo/.codex', 'config.toml')],
      ['notes', 'config.toml'],
    ])
    expect(configuredServers({ config: {} }).size).toBe(0)
  })
})

describe('besideConfigured', () => {
  const linear = { name: 'linear', plugin: null, url: 'http://127.0.0.1:4748/mcp/p/linear@a/linear' }
  const tasks = { name: 'tasks', plugin: 'tasks', url: 'http://127.0.0.1:4748/mcp/p/tasks@b/tasks' }

  it("gives a server whose name Codex's config takes another name and turns the config's entry off for the turn (BTN-2767)", () => {
    const { mcp, off } = besideConfigured([linear, tasks], new Map([['linear', '/home/demo/.codex/config.toml']]))
    expect(mcpArgs(mcp)).toEqual([
      '-c',
      `mcp_servers.linear_even_keel.url="${linear.url}"`,
      '-c',
      `mcp_servers.plugin_tasks_tasks.url="${tasks.url}"`,
    ])
    expect(off).toEqual(['-c', 'mcp_servers.linear.enabled=false'])
  })

  it('changes nothing when the config takes none of the names', () => {
    expect(besideConfigured([linear], new Map([['other', 'config.toml']]))).toEqual({ mcp: [linear], off: [] })
  })

  it("refuses a plugin's server, which the plugin's hooks name, with the entry and its file", () => {
    const taken = new Map([['plugin_tasks_tasks', '/home/demo/.codex/config.toml']])
    expect(() => besideConfigured([tasks], taken)).toThrow(ServerNameTaken)
    expect(() => besideConfigured([tasks], taken)).toThrow(expect.objectContaining({ server: 'plugin_tasks_tasks', file: '/home/demo/.codex/config.toml' }))
  })

  it("reads a call of the other name back as the package server's", () => {
    expect(packageServerName('linear_even_keel')).toBe('linear')
    expect(packageServerName('linear')).toBe('linear')
  })
})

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
