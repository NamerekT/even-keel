import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isPageFile, SessionFiles } from './session-files.js'

describe('SessionFiles', () => {
  let dir: string
  let folder: string
  let files: SessionFiles

  /** As the browser asks: by loopback, with the site's name in Host; the path goes as it is written. */
  const get = (address: string, path: string, headers: Record<string, string> = {}, method = 'GET') =>
    new Promise<{ status: number; type: string | undefined; body: string }>((resolve, reject) => {
      const { host, port } = new URL(address)
      const sent = request({ host: '127.0.0.1', port, path, method, headers: { host, ...headers } }, (response) => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => (body += chunk)).on('end', () => resolve({ status: response.statusCode!, type: response.headers['content-type'], body }))
      })
      sent.once('error', reject).end()
    })

  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'even-keel-pages-')))
    folder = join(dir, 'site')
    mkdirSync(join(folder, 'img'), { recursive: true })
    mkdirSync(join(folder, '.git'))
    writeFileSync(join(folder, 'a b.html'), '<h1>Page</h1>')
    writeFileSync(join(folder, 'style.css'), 'p{}')
    writeFileSync(join(folder, 'img', 'x.svg'), '<svg/>')
    writeFileSync(join(folder, '.env'), 'secret')
    writeFileSync(join(folder, '.git', 'config'), 'secret')
    writeFileSync(join(dir, 'above.txt'), 'secret')
    symlinkSync(dir, join(folder, 'out'), 'junction')
    files = new SessionFiles()
  })
  afterEach(async () => {
    await files.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('serves a page and what lies beside it, each by its type', async () => {
    const address = await files.addressOf('p1/task:ABC-1', join(folder, 'a b.html'))
    expect(address).toMatch(/^http:\/\/[0-9a-f]{32}\.localhost:\d+\/a%20b\.html$/)
    expect(await get(address, '/a%20b.html?v=1')).toEqual({ status: 200, type: 'text/html; charset=utf-8', body: '<h1>Page</h1>' })
    expect(await get(address, '/style.css')).toMatchObject({ type: 'text/css; charset=utf-8', body: 'p{}' })
    expect(await get(address, '/img/x.svg')).toMatchObject({ type: 'image/svg+xml; charset=utf-8', body: '<svg/>' })
    expect(await get(address, '/style.css', { range: 'bytes=1-' })).toMatchObject({ status: 206, body: '{}' })
    expect(await get(address, '/style.css', { range: 'bytes=9-' })).toMatchObject({ status: 416 })
    expect(await get(address, '/style.css', {}, 'HEAD')).toMatchObject({ status: 200, body: '' })
    expect(await get(address, '/style.css', {}, 'POST')).toMatchObject({ status: 405 })
  })

  it.each(['/', '/img', '/img/', '/none.txt', '/../above.txt', '/%2e%2e/above.txt', '/..%5cabove.txt', '/out/above.txt', '/.env', '/.git/config', '/img/../../above.txt', '/a%20b.html%00', '/style.css::$DATA', '/C:/Windows/win.ini', '//above.txt', '/%'])('serves nothing at %s', async (path) => {
    const address = await files.addressOf('p1/task:ABC-1', join(folder, 'a b.html'))
    expect(await get(address, path)).toMatchObject({ status: 404, body: '' })
  })

  it('knows a folder by its token alone, for as long as its owner is kept', async () => {
    const page = join(folder, 'a b.html')
    const address = await files.addressOf('one', page)
    expect(await files.addressOf('one', page)).toBe(address)
    const other = await files.addressOf('two', page)
    expect(other).not.toBe(address)
    for (const host of ['127.0.0.1', 'localhost', `${'0'.repeat(32)}.localhost`, 'evil.example']) expect(await get(address, '/style.css', { host })).toMatchObject({ status: 404 })
    files.keep((owner) => owner === 'two')
    expect(await get(address, '/style.css')).toMatchObject({ status: 404 })
    expect(await get(other, '/style.css')).toMatchObject({ status: 200 })
  })

  it.each([['a.html', true], ['A.HTM', true], ['a.svg', true], ['a.xhtml', true], ['a.png', false], ['html', false]])('%s is a page: %s', (name, page) => {
    expect(isPageFile(name)).toBe(page)
  })
})
