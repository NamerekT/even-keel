import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { originsToClear, pickSites, SiteBook, siteName } from './site-book.js'

const made: string[] = []
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'site-book-'))
  made.push(dir)
  return dir
}

const book = (file?: string) => {
  let now = 1_000
  const made = new SiteBook(file, () => now)
  return { book: made, at: (time: number) => (now = time) }
}

describe('siteName', () => {
  test('a row is a whole site: the registrable domain', () => {
    expect(['mail.example.com', 'docs.example.com', 'example.com.', 'a.b.example.co.uk'].map(siteName)).toEqual(['example.com', 'example.com', 'example.com', 'example.co.uk'])
  })

  test('hosts that share no cookies stay apart', () => {
    expect(['a.github.io', 'b.github.io', 'x.co.uk'].map(siteName)).toEqual(['a.github.io', 'b.github.io', 'x.co.uk'])
  })

  test('localhost is one row, and an address without a domain is itself', () => {
    expect(['localhost', 'app.localhost', '127.0.0.1', '[::1]', 'printer', '10.0.0.7'].map(siteName)).toEqual(['localhost', 'localhost', '127.0.0.1', '::1', 'printer', '10.0.0.7'])
  })
})

describe('SiteBook', () => {
  test('lists the sites opened in a tab that saved something, the latest first', () => {
    const { book: sites, at } = book()
    sites.opened('https://mail.example.com/inbox')
    at(2_000)
    sites.opened('http://localhost:3000/')
    sites.opened('http://localhost:4761/cart')
    at(3_000)
    sites.opened('https://nothing.example.org/')
    sites.saved('http://localhost:3000', true)
    sites.cookies(['.example.com', 'ads.example.net'])

    expect(sites.rows([])).toEqual([
      { site: 'localhost', addresses: ['localhost:3000', 'localhost:4761'], openedAt: 2_000, open: false },
      { site: 'example.com', addresses: ['mail.example.com'], openedAt: 1_000, open: false },
    ])
  })

  test('a site in a tab now comes first and is marked', () => {
    const { book: sites, at } = book()
    sites.opened('https://example.com/')
    at(2_000)
    sites.opened('https://shop.example/')
    sites.cookies(['example.com', 'shop.example'])
    at(9_000)

    expect(sites.rows(['https://docs.example.com/guide']).map(({ site, open, openedAt }) => [site, open, openedAt])).toEqual([
      ['example.com', true, 9_000],
      ['shop.example', false, 2_000],
    ])
  })

  test('a frame of another site is not listed, and its storage goes with its site', () => {
    const { book: sites } = book()
    sites.opened('https://example.com/')
    sites.framed('https://counter.example.net/pixel')
    sites.framed('https://login.example.com/')
    sites.cookies(['example.com', 'example.net'])

    expect(sites.rows([]).map(({ site }) => site)).toEqual(['example.com'])
    expect(sites.origins((site) => site === 'example.net')).toEqual(['https://counter.example.net'])
    expect(sites.origins((site) => site === 'example.com').sort()).toEqual(['https://example.com', 'https://login.example.com'])
  })

  test('pages of the session files and what is no web page are not kept', () => {
    const { book: sites } = book()
    sites.opened('http://0123456789abcdef0123456789abcdef.localhost:4000/report.html')
    sites.opened('about:blank')
    sites.opened('file:///etc/hosts')
    sites.saved('http://0123456789abcdef0123456789abcdef.localhost:4000', true)

    expect(sites.rows([])).toEqual([])
    expect(sites.origins(() => true)).toEqual([])
  })

  test('a signed-out site is forgotten until it is opened again', () => {
    const { book: sites } = book()
    sites.opened('https://example.com/')
    sites.opened('https://shop.example/')
    sites.cookies(['example.com', 'shop.example'])

    sites.cleared((site) => site === 'example.com')

    expect(sites.rows([]).map(({ site }) => site)).toEqual(['shop.example'])
    expect(sites.origins((site) => site === 'example.com')).toEqual([])
  })

  test('is read again from its file without a browser', () => {
    const file = join(folder(), 'deeper', 'sites.json')
    const first = book(file).book
    first.opened('https://example.com/')
    first.cookies(['.example.com'])

    expect(book(file).book.rows([]).map(({ site }) => site)).toEqual(['example.com'])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ cookies: ['example.com'] })
  })
})

describe('pickSites', () => {
  test('names the sites to sign out, or all but the kept ones', () => {
    expect(['a.example', 'b.example'].filter(pickSites({ sites: ['a.example'] }))).toEqual(['a.example'])
    expect(['a.example', 'b.example'].filter(pickSites({ keep: ['a.example'] }))).toEqual(['b.example'])
  })
})

describe('originsToClear', () => {
  test('clears what a tab or a frame was at, the named sites themselves and where their cookies were', () => {
    const { book: sites } = book()
    sites.opened('http://localhost:3000/')
    sites.framed('https://login.example.com/')
    sites.opened('https://shop.example/')

    expect(originsToClear(sites, { sites: ['example.com'] }, ['.api.example.com']).sort()).toEqual([
      'http://api.example.com',
      'http://example.com',
      'https://api.example.com',
      'https://example.com',
      'https://login.example.com',
    ])
  })

  test('writes an IPv6 address as an origin has it', () => {
    expect(originsToClear(book().book, { keep: [] }, ['::1'])).toEqual(['https://[::1]', 'http://[::1]'])
  })
})
