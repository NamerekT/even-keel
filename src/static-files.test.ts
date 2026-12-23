import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { request, type IncomingHttpHeaders } from 'node:http'
import { join } from 'node:path'
import zlib, { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'

const SCRIPT = 'export const text = "a built chunk"\n'.repeat(500)
const IMMUTABLE = 'public, max-age=31536000, immutable'

describe('the built page over the network', () => {
  let fixture: Awaited<ReturnType<typeof serverFixture>>

  beforeEach(async () => {
    fixture = await serverFixture()
    mkdirSync(join(fixture.publicDir, 'assets'))
    put('assets/index-a.js', SCRIPT)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fixture.close()
    rmSync(fixture.publicDir, { recursive: true, force: true })
  })

  it.each(['gzip, deflate, br, zstd', 'br;q=0.5, gzip', '*'])('sends brotli when the browser takes it: %s', async (accepts) => {
    const answer = await get('/assets/index-a.js', accepts)
    expect(answer.headers).toMatchObject({
      'content-encoding': 'br',
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': IMMUTABLE,
      vary: 'Accept-Encoding',
      'content-length': String(answer.body.length),
    })
    expect(answer.body.length).toBeLessThan(SCRIPT.length / 10)
    expect(brotliDecompressSync(answer.body).toString()).toBe(SCRIPT)
  })

  it.each(['gzip, deflate', 'br;q=0, gzip'])('falls back to gzip: %s', async (accepts) => {
    const answer = await get('/assets/index-a.js', accepts)
    expect(answer.headers).toMatchObject({ 'content-encoding': 'gzip', vary: 'Accept-Encoding' })
    expect(gunzipSync(answer.body).toString()).toBe(SCRIPT)
  })

  it.each([undefined, 'identity', 'br;q=0, gzip;q=0', '*;q=0'])('sends the file as it is when neither is taken: %s', async (accepts) => {
    const answer = await get('/assets/index-a.js', accepts)
    expect(answer.headers['content-encoding']).toBeUndefined()
    expect(answer.headers).toMatchObject({ vary: 'Accept-Encoding', 'cache-control': IMMUTABLE })
    expect(answer.body.toString()).toBe(SCRIPT)
  })

  it('compresses the page itself on every route and keeps it revalidated', async () => {
    const page = `<title>Even Keel</title>${'<meta name="x">'.repeat(200)}`
    put('index.html', page)
    for (const path of ['/', '/projects/ABC']) {
      const answer = await get(path, 'br')
      expect(answer.headers).toMatchObject({ 'content-encoding': 'br', 'cache-control': 'no-cache', 'content-type': 'text/html; charset=utf-8' })
      expect(brotliDecompressSync(answer.body).toString()).toBe(page)
    }
  })

  it.each(['app.css', 'icon.svg', 'data.json', 'app.webmanifest'])('compresses the text file %s', async (name) => {
    put(name, SCRIPT)
    expect((await get(`/${name}`, 'br')).headers['content-encoding']).toBe('br')
  })

  it.each(['icon.png', 'font.woff2'])('leaves %s alone', async (name) => {
    put(name, SCRIPT)
    const answer = await get(`/${name}`, 'br, gzip')
    expect(answer.headers['content-encoding']).toBeUndefined()
    expect(answer.headers.vary).toBeUndefined()
    expect(answer.body.toString()).toBe(SCRIPT)
  })

  it('does not compress a file too small to gain', async () => {
    put('tiny.svg', '<svg/>')
    const answer = await get('/tiny.svg', 'br')
    expect(answer.headers['content-encoding']).toBeUndefined()
    expect(answer.headers.vary).toBe('Accept-Encoding')
  })

  it('compresses a file once for all its requests, at the same moment too, and anew when it changed', async () => {
    const compress = vi.spyOn(zlib, 'brotliCompress')
    await Promise.all([get('/assets/index-a.js', 'br'), get('/assets/index-a.js', 'br')])
    await get('/assets/index-a.js', 'br')
    expect(compress).toHaveBeenCalledTimes(1)
    const rebuilt = SCRIPT.replaceAll('built', 'other')
    put('assets/index-a.js', rebuilt)
    utimesSync(join(fixture.publicDir, 'assets/index-a.js'), new Date(), new Date(Date.now() + 5_000))
    expect(brotliDecompressSync((await get('/assets/index-a.js', 'br')).body).toString()).toBe(rebuilt)
    expect(compress).toHaveBeenCalledTimes(2)
  })

  it("gives the frame of a session's HTML a policy of its own, and every other page the closed one (BTN-2217)", async () => {
    put('file-frame.html', '<title>File</title>')
    put('index.html', '<title>Even Keel</title>')
    const frame = (await get('/file-frame.html', undefined)).headers
    const policy = String(frame['content-security-policy']).split('; ')
    expect(policy).toEqual(expect.arrayContaining(["default-src 'none'", "frame-ancestors 'self'", 'sandbox allow-scripts']))
    expect(policy.filter((directive) => directive.startsWith('connect-src'))).toEqual([])
    expect(frame['x-frame-options']).toBe('SAMEORIGIN')
    for (const path of ['/', '/index.html']) {
      const { headers } = await get(path, undefined)
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
      expect(headers['x-frame-options']).toBe('DENY')
    }
  })

  function put(name: string, text: string): void {
    writeFileSync(join(fixture.publicDir, name), text)
  }

  function get(path: string, accepts: string | undefined) {
    return new Promise<{ headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      request(fixture.base + path, { headers: accepts === undefined ? {} : { 'accept-encoding': accepts } }, (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => resolve({ headers: response.headers, body: Buffer.concat(chunks) }))
      }).on('error', reject).end()
    })
  }
})
