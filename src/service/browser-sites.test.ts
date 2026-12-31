import { beforeEach, describe, expect, it, vi } from 'vitest'
import { API_VERSION } from '../link/protocol.js'
import type { MachineBrowser } from '../machine/services.js'
import { noticeOf } from '../notice/notice.js'
import { openDatabase, type Database } from '../storage/database.js'
import { browserSites } from './browser-sites.js'
import type { TabPlaceDeps } from './tab-place.js'

const SESSION = 'session-1'
const PROJECT = '11111111-1111-4111-8111-111111111111'
const ROW = { site: 'example.com', addresses: ['app.example.com'], openedAt: 5, open: false }

const said = (call: Promise<unknown>) => call.then(() => undefined, (error: unknown) => noticeOf(error))

describe('the sites of a session’s browser (BTN-2704)', () => {
  let db: Database
  const sites = vi.fn<MachineBrowser['sites']>()
  const signOutSites = vi.fn<MachineBrowser['signOutSites']>()
  let connected = true

  const routes = () =>
    browserSites({
      db,
      tabs: {
        launches: [{ at: '2026-12-30T10:00:00.000Z', project: PROJECT, task: 'ABC-1', sessionId: SESSION }],
        sessions: () => [],
        chatProject: async () => undefined,
        closed: async () => false,
        own: () => 'hub',
        machineOf: async () => 'laptop-id',
        elsewhere: { connected: () => connected, record: async () => ({ name: 'laptop', about: { api: API_VERSION } as never }), watchTab: async () => ({}) as never },
      } as Partial<TabPlaceDeps> as TabPlaceDeps,
      browserOf: async () => ({ sites, signOutSites }) as Partial<MachineBrowser> as MachineBrowser,
      nameOf: async () => 'laptop',
    })

  beforeEach(async () => {
    db ??= await openDatabase(undefined)
    await db.query('delete from browser_kept_sites')
    connected = true
    sites.mockReset().mockResolvedValue([ROW])
    signOutSites.mockReset().mockResolvedValue()
  })

  it('lists them with the name of the machine whose browser it is', { timeout: 120_000 }, async () => {
    expect(await routes().sites(SESSION)).toEqual({ machine: 'laptop', sites: [ROW] })
    expect(sites).toHaveBeenCalledWith(PROJECT)
  })

  it('signs out of the named site, or of every site but the ones the project keeps', async () => {
    await routes().keep(SESSION, 'example.org', true)
    await routes().signOut(SESSION, ['example.org'])
    await routes().signOut(SESSION)
    expect(signOutSites.mock.calls).toEqual([
      [PROJECT, { sites: ['example.org'] }],
      [PROJECT, { keep: ['example.org'] }],
    ])
  })

  it('keeps the marks on the hub: they are read with the machine away', async () => {
    connected = false
    await routes().keep(SESSION, 'example.com', true)
    expect(await routes().kept(SESSION)).toEqual(['example.com'])
    await routes().keep(SESSION, 'example.com', false)
    expect(await routes().kept(SESSION)).toEqual([])
    expect(await said(routes().sites(SESSION))).toEqual({ code: 'browser.machineOffline', params: { name: 'laptop' } })
  })

  it('says a machine of an older build is to be updated', async () => {
    const unknown = new Error('the machine knows no command browser.sites')
    sites.mockRejectedValue(unknown)
    signOutSites.mockRejectedValue(unknown)
    const old = { code: 'browser.sitesOldMachine', params: { name: 'laptop' } }
    expect(await said(routes().sites(SESSION))).toEqual(old)
    expect(await said(routes().signOut(SESSION, ['example.com']))).toEqual(old)
  })

  it('refuses a session Even Keel did not start', async () => {
    expect(await said(routes().kept('other'))).toMatchObject({ code: 'browser.noSession' })
  })
})
