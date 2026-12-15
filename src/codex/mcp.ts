import { gatewayName, type SessionMcp } from '../agent/contract.js'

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
