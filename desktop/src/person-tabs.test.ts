import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

const PAGE = `<title>Start</title><button id="press" onclick="document.title = 'Pressed'">Press</button> <button id="ask" onclick="document.title = confirm('Sure?') ? 'Yes' : 'No'">Ask</button> <a id="file" href="/report.txt">Report</a>`

describe.skipIf(electron === undefined)('a tab the person opened in the app, in the real Electron (BTN-2473)', { timeout: 60_000 }, () => {
  let pages: Site
  let seen: Record<string, unknown>

  beforeAll(async () => {
    pages = await site({
      '/': PAGE,
      '/blank': '<title>Blank</title><h1>Blank</h1>',
      '/window': '<title>Window</title><h1>Window</h1>',
      '/away': (_req, res) => void res.writeHead(302, { location: 'http://away.example.com/seen' }).end(),
      '/seen': (req, res) => void res.writeHead(200, { 'content-type': 'text/plain' }).end(Object.keys(req.headers).filter((name) => name.includes('keel')).join() || 'nothing of ours'),
      '/report.txt': (_req, res) => void res.writeHead(200, { 'content-disposition': 'attachment; filename="report.txt"' }).end('the report'),
    })
    seen = await runElectron('person-tabs', [pages.origin])
    expect(seen.failed).toBeUndefined()
  }, 60_000)
  afterAll(() => pages?.close())

  it('is driven by the agent in the very page the person has', () => {
    expect([seen.opened, seen.same]).toEqual([['tab'], 'kept,Pressed'])
  })

  it("has no debugger until the session's first call of it (BTN-2862)", () => {
    expect(seen.attached).toEqual([false, true])
    expect(seen.listed).toContain('the user opened it')
  })

  it('has none in an empty tab the person writes an address into, nor in the window its site opens', () => {
    expect(seen.blank).toEqual([false, false, true, true])
    expect(seen.blankLook).toContain('Blank')
  })

  it('pictures a place the person points at without drawing the site anew (BTN-2643)', () => {
    // Pictures, the session's own code at work in the page, and no picture of the library's.
    expect(seen.places).toEqual([true, true, false])
  })

  it("keeps the person's sign-ins,and has those of the agents' old store where the site had none", () => {
    expect([seen.kept, seen.keptStorage]).toEqual(['person', null])
    expect([seen.brought, seen.storage]).toEqual(['agent', 'agent'])
    expect(seen.stores).toEqual([true, true, true])
  })

  it("asks the person what the site asks at their press, and nobody at the agent's", () => {
    expect(seen.agentAnswer).toEqual(['No'])
    expect(seen.agentAsked).toContain('confirm dialog dismissed: "Sure?"')
    expect(seen.personAnswer).toEqual(['Yes', 'Sure?'])
  })

  it('asks the person whether to leave a page that wants to stay', () => {
    expect([seen.stayed, seen.questions]).toEqual([['kept', false], 3])
  })

  it("puts the person's download into their own folder, and gives the agent's to the session", () => {
    expect(seen.own).toEqual(['report.txt'])
    expect((seen.by as string[]).slice(0, 2)).toEqual(['person', 'agent'])
  })

  it('leads localhost to the machine of each tab, with one store for them all', () => {
    expect(seen.here).toContain('Start')
    expect(seen.elsewhere).toContain('does not answer on the machine of the session')
    expect(new Set(seen.oneStore as boolean[])).toEqual(new Set([true]))
  })

  it("keeps the machine's name from the other sites", () => {
    expect(seen.away).toBe('nothing of ours')
  })

  it('outlives a start of the hub, which hears of it', () => {
    expect(seen.told).toEqual({ kind: 'tabs', tabs: [{ machine: 'machine', scope: { project: 'project', task: 'ABC-1' }, names: ['tab'] }] })
    expect(seen.alive).toBe(true)
  })
})
