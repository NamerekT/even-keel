import { readFile, stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { acceptsEncoding } from './server-response.js'
import { secureFrame, securePage } from './server-security.js'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}
const TEXT = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest'])
const FILE_FRAME = '/file-frame.html'
const MIN_BYTES = 1024
/** On the whole build level 9 takes 0.6 s and is 9% bigger than level 11, which takes 7.6 s (BTN-2109). */
const BROTLI_LEVEL = 9
/** A build has about 70 text files; older builds' files go first. */
const MAX_KEPT = 200

type Encoding = 'br' | 'gzip'

/** Compressed files by encoding and path; a promise, so requests of one moment share one compression. */
const kept = new Map<string, { stamp: string; body: Promise<Buffer> }>()

/** A file of the built page; a path without an extension is a route of the page, so `index.html`. */
export async function serveStatic(publicDir: string, path: string, response: ServerResponse): Promise<void> {
  const root = normalize(publicDir + sep)
  const isClientRoute = !path.startsWith('/api/') && extname(path) === ''
  const file = normalize(join(root, isClientRoute ? 'index.html' : decodeURIComponent(path)))
  if (!file.startsWith(root)) {
    response.writeHead(404).end()
    return
  }
  const type = extname(file)
  const text = TEXT.has(type)
  let body: Buffer
  let encoding: Encoding | null
  try {
    const { size, mtimeMs } = await stat(file)
    encoding = text && size >= MIN_BYTES ? encodingFor(response) : null
    body = encoding === null ? await readFile(file) : await compressed(file, encoding, `${size} ${mtimeMs}`)
  } catch {
    if (isClientRoute) {
      response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('The web client is not built: run npm run build')
      return
    }
    response.writeHead(404).end()
    return
  }
  if (path === FILE_FRAME) secureFrame(response)
  else if (type === '.html') securePage(response)
  response.writeHead(200, {
    'content-type': CONTENT_TYPES[type] ?? 'application/octet-stream',
    'content-length': body.length,
    'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...(text ? { vary: 'Accept-Encoding' } : {}),
    ...(encoding === null ? {} : { 'content-encoding': encoding }),
  })
  response.end(body)
}

function encodingFor(response: ServerResponse): Encoding | null {
  if (acceptsEncoding(response, 'br')) return 'br'
  return acceptsEncoding(response, 'gzip') ? 'gzip' : null
}

/** `stamp` — the file's size and time: a rebuilt file of the same name is compressed anew. */
function compressed(file: string, encoding: Encoding, stamp: string): Promise<Buffer> {
  const key = `${encoding} ${file}`
  const found = kept.get(key)
  if (found?.stamp === stamp) return found.body
  const body = readFile(file).then((content) => compress(content, encoding))
  kept.delete(key)
  kept.set(key, { stamp, body })
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
  body.catch(() => {
    if (kept.get(key)?.body === body) kept.delete(key)
  })
  return body
}

function compress(content: Buffer, encoding: Encoding): Promise<Buffer> {
  if (encoding === 'gzip') return promisify<Buffer, Buffer>(zlib.gzip)(content)
  const params = { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_LEVEL, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.length }
  return promisify<Buffer, zlib.BrotliOptions, Buffer>(zlib.brotliCompress)(content, { params })
}
