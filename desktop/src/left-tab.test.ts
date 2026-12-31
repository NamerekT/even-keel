import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

const PAGE = `<title>Sign in</title><script>var loads = sessionStorage.loads = Number(sessionStorage.loads ?? 0) + 1</script>
<button id="press" onclick="document.title = 'Pressed'">Press</button> <button id="pop" onclick="window.open('/popup')">Window</button>
<button id="ask" onclick="document.title = confirm('Sure?') ? 'Yes' : 'No'">Ask</button> <button id="tell" onclick="alert('Hello'); document.title = 'Told'">Tell</button> <a id="file" href="/report.txt">Report</a>`

describe.skipIf(electron === undefined)('a tab left to the person in the app, in the real Electron (BTN-2714)', { timeout: 60_000 }, () => {
  let pages: Site
  let seen: Record<string, unknown>

  beforeAll(async () => {
    pages = await site({
      '/': PAGE,
      '/popup': '<title>Popup</title><h1>Popup</h1>',
      '/other': '<title>Other</title><h1>Other</h1>',
      '/report.txt': (_req, res) => void res.writeHead(200, { 'content-disposition': 'attachment; filename="report.txt"' }).end('the report'),
    })
    seen = await runElectron('left-tab', [pages.origin])
    expect(seen.failed).toBeUndefined()
  }, 60_000)
  afterAll(() => pages?.close())

  it('takes the debugger off and loads the page again, asking nobody whether to leave it', () => {
    expect([seen.withDebugger, seen.alone]).toEqual([true, [false, 2, 0]])
    expect(seen.left).toContain('tab main is left to the user')
  })

  it('keeps the name of the tab, for the hub and the page of the hub', () => {
    expect([seen.names, seen.shown]).toEqual([['main'], ['agent:project/ABC-1/main']])
    expect(seen.listed).toContain('left to the user')
  })

  it("opens the site's window with no debugger, which knows its opener and stands beside the tab", () => {
    expect(seen.popup).toEqual([false, true])
    expect(seen.windows).toEqual([['popup-1'], ['agent:project/ABC-1/main', 'agent:project/ABC-1/popup-1']])
  })

  it('leaves the person what a browser does: questions, files, addresses and marking places', () => {
    expect(seen.asked).toEqual(['Sure?', 'Hello'])
    expect(seen.own).toEqual(['report.txt'])
    expect(seen.places).toEqual([true, false])
    expect([seen.navigated, seen.bad, seen.asksToLeave]).toEqual([['Mine', null], 'browser.badAddress', 1])
  })

  it('keeps the closed addresses closed with no gate over the page', () => {
    expect([seen.closed, seen.closedFetch]).toEqual(['browser.addressClosed', 'closed'])
  })

  it('takes the debugger back at the next call, with the page as it stands and the window as a tab', () => {
    expect(seen.again).toEqual([true, true, 'person', true])
    expect(seen.back).toContain('the tab is yours again')
    expect(seen.after).toEqual([['main', 'popup-1'], ['agent:project/ABC-1/main', 'agent:project/ABC-1/popup-1']])
    expect(seen.popupLook).toContain('Popup')
    expect(seen.acted).toBe('Pressed')
  })

  it('is closed by the person without the debugger coming back', () => {
    expect((seen.gone as [string, boolean])[0]).not.toContain('main:')
    expect((seen.gone as [string, boolean])[1]).toBe(true)
  })
})
