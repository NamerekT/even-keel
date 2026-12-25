// Where the service of this computer is: its address and its data folder. Apart from the config, since the desktop app
// takes it along into its installer (`desktop/src/here.ts`).
import { join } from 'node:path'
import { fail } from './notice/notice.js'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 4747

/** Where the service listens: `EVEN_KEEL_HOST` and `EVEN_KEEL_PORT`, loopback and 4747 without them. */
export function listenOf(env: NodeJS.ProcessEnv): { host: string; port: number } {
  const host = env.EVEN_KEEL_HOST?.trim() || DEFAULT_HOST
  const text = env.EVEN_KEEL_PORT?.trim() || String(DEFAULT_PORT)
  const port = /^\d+$/.test(text) ? Number(text) : NaN
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('config.port', { value: text })
  return { host, port }
}

/** The address this machine reaches the service on: a wildcard `host` through loopback, IPv6 in brackets. */
export function localUrlOf(listen: { host: string; port: number }): string {
  const reach = ['', '0.0.0.0', '::'].includes(listen.host) ? '127.0.0.1' : listen.host
  return `http://${reach.includes(':') ? `[${reach}]` : reach}:${listen.port}`
}

/** The data folder of a package installed by npm: npm replaces the package's own folder at every update. */
export function dataDirOf(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, userHome: string): string {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(userHome, 'AppData', 'Local'), 'even-keel')
  if (platform === 'darwin') return join(userHome, 'Library', 'Application Support', 'even-keel')
  return join(env.XDG_DATA_HOME || join(userHome, '.local', 'share'), 'even-keel')
}
