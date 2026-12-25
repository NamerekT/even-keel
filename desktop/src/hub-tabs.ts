import { Agent, request as plain } from 'node:http'
import { Agent as SecureAgent, request as secure } from 'node:https'
import { carryTabs, type CarryTab, type TabPost } from '../../src/link/tab-line.js'
import { hubCa } from './hub-tunnel.js'

const PATHS: Record<TabPost, string> = { open: '/api/app/tab', frame: '/api/app/tab/frame', file: '/api/app/tab/file' }

/**
 * The way of the app's tabs to people elsewhere (`docs/browser/app.md`), by the sign-in of the hub's page, `cookie`. Not
 * Electron's `fetch`: it shares its six connections to one address with that page, and one is taken for good.
 */
export function tabsTo(hub: string, app: string, cookie: string): CarryTab {
  const isSecure = new URL(hub).protocol === 'https:'
  return carryTabs({
    agent: (maxSockets) => (isSecure ? new SecureAgent({ keepAlive: true, maxSockets, ...hubCa() }) : new Agent({ keepAlive: true, maxSockets })),
    post: (what, agent, headers) => {
      const url = new URL(`${PATHS[what]}?${new URLSearchParams({ app })}`, hub)
      return (isSecure ? secure : plain)(url, { method: 'POST', agent, headers: { ...headers, ...(cookie !== '' && { cookie }) } })
    },
  })
}
