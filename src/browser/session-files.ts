import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, dirname, extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { rangeOf } from '../server-response.js'
import { SHOWN_TYPES } from '../sessions/inbox.js'
import { fileInside } from './folder.js'
import { readState, writeState } from './kept-tabs.js'

const PAGES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
}
const TYPES: Record<string, string> = {
  ...SHOWN_TYPES,
  ...PAGES,
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
}

/** The files a tab shows as a page of their own. */
export const isPageFile = (path: string): boolean => Object.hasOwn(PAGES, extname(path).toLowerCase())

interface Root {
  owner: string
  folder: string
  /** A run before this one gave its address out: a tab of the desktop app may stand at it with no word of it here. */
  before?: true
}

/** What a restart keeps, so that the addresses given out stay good. */
interface Given {
  port: number
  roots: [string, Root][]
}

const SITE = /^([0-9a-f]{32})\.localhost$/

/**
 * The HTML files of the sessions as pages of this machine's browser (BTN-2211, `docs/browser/files.md`): each folder is
 * a site of its own on loopback, `http://<token>.localhost:<port>/`, so its page keeps its own storage, reaches the
 * files beside it and nothing above. Only the browser that was given the address knows the token.
 */
export class SessionFiles {
  private readonly roots = new Map<string, Root>()
  private listening: Promise<Server> | undefined
  private port = 0

  /** `file` — the addresses given out stay good after a restart (BTN-2592): the same tokens on the same port. */
  constructor(private readonly file?: string) {
    const given = readState<Given>(file)
    if (given === undefined) return
    this.port = given.port
    for (const [token, root] of given.roots) this.roots.set(token, { ...root, before: true })
    // Ahead of any call: a tab of the desktop app may be loaded anew at any time.
    if (this.roots.size > 0) void this.server().catch(() => {})
  }

  /** The address of a page file by its real path; the same one for the owner while its folder is kept. */
  async addressOf(owner: string, path: string): Promise<string> {
    const folder = dirname(path)
    let token = [...this.roots].find(([, root]) => root.owner === owner && root.folder === folder)?.[0]
    const known = token !== undefined
    if (token === undefined) this.roots.set((token = randomBytes(16).toString('hex')), { owner, folder })
    const port = await this.listeningPort()
    if (!known) this.save()
    // As the browser itself writes it, to be compared with a tab's address.
    return new URL(`http://${token}.localhost:${port}/${encodeURIComponent(basename(path))}`).href
  }

  /** An address of a run before as it is now; one of no file here comes back as it was; `gone` — its file or folder is served no more. */
  async current(address: string): Promise<string | 'gone'> {
    const url = new URL(address)
    const token = SITE.exec(url.hostname)?.[1]
    if (token === undefined) return address
    const root = this.roots.get(token)
    const named = namedBy(url.pathname)
    if (root === undefined || named === undefined || typeof (await fileInside(root.folder, named)) === 'string') return 'gone'
    url.port = String(await this.listeningPort())
    return url.href
  }

  /** Closes the folders of every other owner; `before` — of a folder a run before this one served. */
  keep(kept: (owner: string, before: boolean) => boolean): void {
    let changed = false
    for (const [token, root] of this.roots) if (!kept(root.owner, root.before === true)) changed = this.roots.delete(token)
    if (changed) this.save()
  }

  async close(): Promise<void> {
    this.roots.clear()
    const server = await this.listening?.catch(() => undefined)
    if (server === undefined) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private async listeningPort(): Promise<number> {
    return ((await this.server()).address() as AddressInfo).port
  }

  private save(): void {
    if (this.file === undefined || this.port === 0) return
    try {
      writeState(this.file, { port: this.port, roots: [...this.roots].map(([token, { owner, folder }]) => [token, { owner, folder }]) } satisfies Given)
    } catch {
      // The addresses of this run are then the last ones: the next gives new ones.
    }
  }

  private server(): Promise<Server> {
    if (this.listening !== undefined) return this.listening
    const server = createServer((request, response) => void this.answer(request, response).catch(() => response.destroy()))
    const listen = (port: number) =>
      new Promise<Server>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', () => resolve(server.unref()))
      })
    // The port of the run before may be another's by now.
    const listening = listen(this.port)
      .catch((error: unknown) => (this.port === 0 ? Promise.reject(error) : listen(0)))
      .then((open) => {
        const { port } = open.address() as AddressInfo
        const moved = port !== this.port
        this.port = port
        if (moved) this.save()
        return open
      })
    listening.catch(() => (this.listening = undefined))
    return (this.listening = listening)
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number) => void response.writeHead(status, { 'content-type': 'text/plain', 'content-length': 0 }).end()
    const token = /^([0-9a-f]{32})\.localhost(?::\d+)?$/.exec(request.headers.host ?? '')?.[1]
    const root = token === undefined ? undefined : this.roots.get(token)
    if (root === undefined) return refuse(404)
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405)
    const named = namedBy(request.url ?? '/')
    const found = named === undefined ? 'gone' : await fileInside(root.folder, named)
    if (typeof found === 'string') return refuse(404)
    const headers = {
      'content-type': TYPES[extname(found.path).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // The token is in the address: no other site gets it or reads by it.
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': 'same-origin',
      'accept-ranges': 'bytes',
    }
    const range = rangeOf(request.headers.range, found.size)
    if (range === 'unsatisfiable') return void response.writeHead(416, { ...headers, 'content-range': `bytes */${found.size}`, 'content-length': 0 }).end()
    const { start, end } = range ?? { start: 0, end: found.size - 1 }
    response.writeHead(range === null ? 200 : 206, { ...headers, 'content-length': end - start + 1, ...(range !== null && { 'content-range': `bytes ${start}-${end}/${found.size}` }) })
    if (request.method === 'HEAD' || found.size === 0) return void response.end()
    // By the length told above: the session may be writing the file right now.
    await pipeline(createReadStream(found.path, { start, end }), response)
  }
}

/** The path under the root an address names; `undefined` — it is none: a way up, a hidden file, another drive or stream of Windows. */
function namedBy(url: string): string | undefined {
  let path: string
  try {
    path = decodeURIComponent(url.replace(/[?#].*$/s, ''))
  } catch {
    return undefined
  }
  const parts = path.split('/').slice(1)
  if (parts.length === 0 || /[\0\\:]/.test(path) || parts.some((part) => part === '' || part.startsWith('.'))) return undefined
  return parts.join('/')
}
