import { request as plain } from 'node:http'
import { request as secure } from 'node:https'
import type { Duplex } from 'node:stream'
import { getCACertificates } from 'node:tls'
import { openTunnel, TUNNEL_HEADERS } from '../../src/browser/tunnel.js'
import type { AgentPlace } from './agent-tabs.js'

const OPEN_MS = 15_000

/** Those of the system too: Chromium trusts them, and the hub's page opens by them. */
function trusted(): string[] | undefined {
  try {
    return [...new Set([...getCACertificates('default'), ...getCACertificates('system')])]
  } catch {
    return undefined
  }
}

let known: { ca: string[] | undefined } | undefined

/** A way through the hub to the `localhost` of a session's machine (`docs/browser/app.md`); `cookie` — the sign-in of the hub's page. */
export function tunnelTo(hub: string, app: string, { machine, project }: AgentPlace, cookie: string): Promise<Duplex> {
  const url = new URL(`/api/app/tunnel?${new URLSearchParams({ app, machine, project })}`, hub)
  const headers = { ...TUNNEL_HEADERS, ...(cookie !== '' && { cookie }) }
  if (url.protocol !== 'https:') return openTunnel(plain(url, { headers, agent: false }), OPEN_MS)
  known ??= { ca: trusted() }
  return openTunnel(secure(url, { headers, agent: false, ...(known.ca !== undefined && { ca: known.ca }) }), OPEN_MS)
}
