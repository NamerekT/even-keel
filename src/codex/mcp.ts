import { join } from 'node:path'
import { gatewayName, type SessionMcp } from '../agent/contract.js'

/** Ends the name a package server goes under when a `config.toml` Codex reads takes its own. */
const ASIDE = '_even_keel'

/**
 * The gateway's servers for a Codex turn, as `-c mcp_servers.<name>.url=…` overrides: Codex's own `config.toml` is
 * never written, and the turn holds no credentials — the gateway adds them. A JSON string is a valid TOML basic string.
 * A server's own call timeout goes as `tool_timeout_sec` (60 s by default), in whole seconds rounded up (BTN-2154).
 */
export function mcpArgs(servers: readonly SessionMcp[]): string[] {
  return servers.flatMap((server) => {
    const name = `mcp_servers.${gatewayName(server)}`
    const timeout = server.timeout === undefined ? [] : ['-c', `${name}.tool_timeout_sec=${Math.ceil(server.timeout / 1000)}`]
    return ['-c', `${name}.url=${JSON.stringify(server.url)}`, ...timeout]
  })
}

interface Origin {
  file?: string
  dotCodexFolder?: string
}

/** The servers of a `config/read` answer — the folder's and the project's files merged — each with its entry's file. */
export function configuredServers(answer: unknown): Map<string, string> {
  const { config, origins = {} } = answer as { config?: { mcp_servers?: Record<string, unknown> }; origins?: Record<string, { name?: Origin }> }
  return new Map(
    Object.keys(config?.mcp_servers ?? {}).map((server) => {
      const origin = Object.entries(origins).find(([key]) => key.startsWith(`mcp_servers.${server}.`))?.[1].name
      const file = origin?.file ?? join(origin?.dotCodexFolder ?? '', 'config.toml')
      return [server, file]
    }),
  )
}

/** A plugin's server has an entry under its name: the plugin's hooks and rules would miss it under any other. */
export class ServerNameTaken extends Error {
  constructor(
    readonly server: string,
    readonly file: string,
  ) {
    super(`${file} has its own mcp_servers.${server}`)
  }
}

/**
 * The servers under names `configured` does not take, and the flags that turn the taken entries off for the turn. Codex
 * merges a `-c` override into a file's entry of the same name: a command server then fails the start, and `enabled`,
 * `enabled_tools` or `http_headers` carry over (BTN-2767).
 */
export function besideConfigured(servers: readonly SessionMcp[], configured: ReadonlyMap<string, string>): { mcp: SessionMcp[]; off: string[] } {
  const off: string[] = []
  const mcp = servers.map((server) => {
    const name = gatewayName(server)
    const file = configured.get(name)
    if (file === undefined) return server
    if (server.plugin !== null) throw new ServerNameTaken(name, file)
    off.push('-c', `mcp_servers.${name}.enabled=false`)
    return { ...server, name: `${name}${ASIDE}` }
  })
  return { mcp, off }
}

/** A rollout's server name as the rest of Even Keel knows it. */
export function packageServerName(server: string): string {
  return server.endsWith(ASIDE) ? server.slice(0, -ASIDE.length) : server
}
