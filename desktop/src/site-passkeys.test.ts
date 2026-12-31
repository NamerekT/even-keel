import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

describe.skipIf(electron === undefined)('passkeys in the tabs of sites, in the real Electron', { timeout: 60_000 }, () => {
  let pages: Site
  let said: { failed?: string; insecure: string; quiet: Record<string, unknown>; button: unknown; before: unknown[]; after: unknown[] }

  beforeAll(async () => {
    const top: string[] = []
    pages = await site({ '/': (_request, response) => void response.writeHead(200, { 'content-type': 'text/html' }).end(top.join('')), '/frame': '<p>frame</p>' })
    const { port } = new URL(pages.origin)
    top.push('<iframe name="same" src="/frame"></iframe>', `<iframe name="other" src="http://127.0.0.1:${port}/frame" allow="publickey-credentials-get *"></iframe>`, '<iframe name="inner" srcdoc="<p>inner</p>"></iframe>')
    said = await runElectron('site-passkeys', [port])
    expect(said.failed).toBeUndefined()
  }, 60_000)

  afterAll(() => pages?.close())

  // What Electron itself answers, in the page and in a frame of another site.
  const own = { available: true, capability: true }

  it("leaves the browser's answers as they are with the setting off", () => {
    expect(said.before).toEqual([own, own])
  })

  it.each(['top', 'same', 'other', 'inner', 'popup', 'popupFrame', 'agent'])('with the setting on says there is no quiet request, and one asked all the same waits until it is aborted: %s', (where) => {
    expect(said.quiet[where]).toEqual({ available: false, capability: false, first: 'waits', aborted: 'AbortError' })
  })

  it('makes a passkey and gives it to the button, after a quiet request of the page', () => {
    expect(said.button).toEqual({ first: 'waits', reason: 'the button', same: true, password: 'NotSupportedError' })
  })

  it('gives a page loaded anew the browser\'s answers again once the setting is off', () => {
    expect(said.after).toEqual([own, own])
  })

  it('leaves a page without HTTPS as it is', () => {
    expect(said.insecure).toBe('plain.test,false,undefined,undefined')
  })
})
