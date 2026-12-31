import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers } from './host.js'

const engine = testEngine()
const TARGET = { project: 'p1', task: 'ABC-1' }
const ALL_SAVED = 'cookie brief storage base'

/** Saves a sign-in in every kind of storage the page has, then stands on `/`. */
const IN = `<script>
  document.cookie = 'token=1; max-age=3600'
  // A cookie of the session alone: the browser drops it when it closes, and Even Keel keeps it in a file of its own.
  document.cookie = 'brief=1'
  localStorage.token = '1'
  const open = indexedDB.open('keep')
  open.onupgradeneeded = () => open.result.createObjectStore('all')
  open.onsuccess = () => {
    const write = open.result.transaction('all', 'readwrite')
    write.objectStore('all').put('1', 'token')
    write.oncomplete = () => location.replace('/')
  }
</script>`
/** Says in its title what of the sign-in is still there. */
const SHOW = `<script>
  (async () => {
    const bases = await indexedDB.databases()
    const had = [document.cookie.includes('token') && 'cookie', document.cookie.includes('brief') && 'brief', localStorage.token && 'storage', bases.length > 0 && 'base']
    document.title = had.filter(Boolean).join(' ') || 'nothing'
  })()
</script>`

describe.skipIf(engine === undefined)('the sign-ins of a real browser', { timeout: 60_000 }, () => {
  let web: Site
  let dir: string
  let browsers: Browsers
  // The same server under two names is two sites.
  let one: string
  let two: string

  beforeAll(async () => {
    web = await site({ '/in': IN, '/': SHOW })
    one = web.origin
    two = web.origin.replace('127.0.0.1', 'localhost')
  })
  afterAll(() => web.close())

  const make = () =>
    new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-sites-'))
    browsers = make()
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const titleShows = (name: string, had: string) =>
    vi.waitFor(async () => expect(await browsers.look(TARGET, name, {})).toContain(`"${had}"`), { timeout: 10_000 })
  const signIn = async (name: string, origin: string): Promise<void> => {
    await browsers.openFor({ ...TARGET, name }, `${origin}/in`)
    await titleShows(name, ALL_SAVED)
  }
  const names = async (): Promise<string[]> => (await browsers.sites('p1')).map((row) => row.site).sort()

  it('signs out of one site, loads its tab again and leaves the other', async () => {
    await signIn('a', one)
    await signIn('b', two)
    expect(await names()).toEqual(['127.0.0.1', 'localhost'])

    await browsers.signOut('p1', { sites: ['127.0.0.1'] })

    await titleShows('a', 'nothing')
    await browsers.openFor({ ...TARGET, name: 'b' }, `${two}/`)
    await titleShows('b', ALL_SAVED)
    expect(await names()).toEqual(['localhost'])
  })

  it('keeps the kept site through a sign-out of all and a restart, and lists it with no browser running', async () => {
    await signIn('a', one)
    await signIn('b', two)

    await browsers.signOut('p1', { keep: ['localhost'] })
    await browsers.close()
    browsers = make()

    expect(await names()).toEqual(['localhost'])
    await browsers.openFor({ ...TARGET, name: 'a' }, `${one}/`)
    await titleShows('a', 'nothing')
    await browsers.openFor({ ...TARGET, name: 'b' }, `${two}/`)
    await titleShows('b', ALL_SAVED)
  })
})
