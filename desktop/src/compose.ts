// The Compose files of a hub in Docker (docs/desktop/docker.md): ours with other ports and more machines, and what a
// folder's own files hold. As text, so that the comments a person will read by hand stay.
import { posix, win32 } from 'node:path'

export const IMAGE = 'ghcr.io/namerekt/even-keel'

/** The port of the page and the machines' one, inside the container and as a rule outside. */
export const PAGE_PORT = 4747
export const MACHINES_PORT = 4749

export interface Ports {
  page: number
  machines: number
}

/** The file of the repository a hub with so many machines starts from. */
export const templateOf = (machines: number): string => (machines === 0 ? 'compose.yaml' : 'compose.hub-machine.yaml')

function replaced(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`the Compose file has no ${from}`)
  return text.replaceAll(from, () => to)
}

/** `template` with these ports of the computer and `machines` machines; throws on a file it does not know. */
export function composeOf(template: string, machines: number, ports: Ports): string {
  let text = template.replaceAll('\r\n', '\n')
  text = replaced(text, `"127.0.0.1:${PAGE_PORT}:${PAGE_PORT}"`, `"127.0.0.1:${ports.page}:${PAGE_PORT}"`)
  text = replaced(text, `}:${MACHINES_PORT}:${MACHINES_PORT}"`, `}:${ports.machines}:${MACHINES_PORT}"`)
  if (machines < 2) return text
  const block = /^ {2}machine:\n(?: {4}.*\n)+/m.exec(text)?.[0]
  if (block === undefined) throw new Error('the Compose file has no machine')
  const plain = block.replace(/^ *#.*\n/gm, '')
  const names = Array.from({ length: machines - 1 }, (_, at) => `machine-${at + 2}`)
  const more = names.map((name) => replaced(replaced(replaced(plain, '  machine:\n', `  ${name}:\n`), 'hostname: even-keel-machine\n', `hostname: even-keel-${name}\n`), 'machine-home:', `${name}-home:`))
  text = text.replace(block, () => [block, ...more].join('\n'))
  return replaced(text, '\n  machine-home:\n', `\n  machine-home:\n${names.map((name) => `  ${name}-home:\n`).join('')}`)
}

const MAIN_FILE = /^(?:docker-)?compose\.ya?ml$/i

/** A file of the folder Compose reads by itself: never written over. */
export const isComposeFile = (name: string): boolean => name === '.env' || MAIN_FILE.test(name) || /^(?:docker-)?compose\.override\.ya?ml$/i.test(name)

/** Without one Compose looks for it in the folders above. */
export const isMainFile = (name: string): boolean => MAIN_FILE.test(name)

export interface ComposeHub {
  service: string
  /** The page's port on this computer. */
  port: number
  /** The owner key. */
  key: string
  machines: { service: string; host: string | null }[]
}

interface ComposeService {
  hostname?: string
  environment?: Record<string, string | null>
  ports?: { target: number; published?: string }[]
}

/** The hub of a folder by `docker compose config --format json`; `null` — another program's files, or none that can be read. */
export function hubIn(config: string): ComposeHub | null {
  let services: [string, ComposeService][]
  try {
    services = Object.entries((JSON.parse(config) as { services?: Record<string, ComposeService> }).services ?? {})
  } catch {
    return null
  }
  const isMachine = ({ environment }: ComposeService) => environment?.EVEN_KEEL_MACHINE === '1'
  for (const [service, its] of services) {
    const key = its.environment?.EVEN_KEEL_TOKEN
    const port = Number(its.ports?.find(({ target }) => target === PAGE_PORT)?.published)
    if (!key || !port || isMachine(its)) continue
    const machines = services.filter(([, each]) => isMachine(each)).map(([name, { hostname }]) => ({ service: name, host: hostname ?? null }))
    return { service, port, key, machines }
  }
  return null
}

/** The rules of paths `folder` is written by: the tests of Windows' ones run elsewhere too. */
export const pathsOf = (folder: string): typeof win32 => (/^[a-z]:|\\/i.test(folder) ? win32 : posix)

/**
 * The Compose project of a new folder: named as Compose itself would, but never as one that has containers or volumes
 * already, for `up` would take those over.
 */
export function projectNameOf(folder: string, there: readonly string[]): string {
  const own = pathsOf(folder).basename(folder).toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[_-]+/, '')
  const name = own === '' ? 'even-keel' : own
  if (!there.includes(name)) return name
  let count = 2
  while (there.includes(`${name}-${count}`)) count++
  return `${name}-${count}`
}
