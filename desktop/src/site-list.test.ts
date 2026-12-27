import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

const PAGE = `<title>Order</title>
<style>body { margin: 20px; height: 1500px } iframe { display: block; width: 400px; height: 200px; border: 0 } #low { margin-top: 20px }</style>
<form onsubmit="window.sent = 1; return false"><input id="drink" list="drinks"></form>
<datalist id="drinks"><option>Flat white</option><option>Filter</option><option value="Raf" label="sweet"></option></datalist>
<button id="away" onclick="document.documentElement.requestFullscreen()">Away</button>
<button id="order" onclick="dialog.showModal()">Order</button>
<dialog id="dialog"><input id="inside" list="drinks"></dialog>
<iframe id="frame" srcdoc="<input id=f list=l><datalist id=l><option>Mocha</datalist>"></iframe>
<input id="low" list="drinks">
<script>
  window.log = []
  window.sent = 0
  for (const type of ['input', 'change', 'keydown']) addEventListener(type, (event) => log.push(event.key ? type + ':' + event.key : type), true)
</script>`

describe.skipIf(electron === undefined)("the suggestions of a field with a <datalist> in the app's tab (BTN-2634)", { timeout: 60_000 }, () => {
  let pages: Site
  let seen: Record<string, unknown>

  beforeAll(async () => {
    pages = await site({ '/': PAGE })
    seen = await runElectron('site-list', [pages.origin])
    expect(seen.failed).toBeUndefined()
  }, 60_000)
  afterAll(() => pages?.close())

  it('stand under their field, wherever the page is scrolled and inside a frame', () => {
    expect(seen.under).toEqual([0, 0, true])
    expect(seen.scrolled).toEqual([0, 0])
    expect(seen.framed).toEqual([0, 0, 'Mocha'])
  })

  it('are picked by the arrows and Enter, which the site does not hear and no form is sent by', () => {
    expect(seen.byKeys).toEqual(['Flat white', 0, 'keydown:f,input,input,change'])
  })

  it('are picked by the mouse, and the field keeps the focus', () => {
    expect(seen.byMouse).toEqual(['Filter', 'drink', 'input,change'])
  })

  it('are sent away by Escape, which the site does not hear', () => {
    expect(seen.escaped).toEqual(['r', 'keydown:r,input'])
  })

  it('leave the site its window once the field is left', () => {
    expect(seen.fullScreen).toBe(true)
  })

  it("stay shut at the agent's typing, and close when it takes the tab", () => {
    expect(seen.agent).toEqual(['f', null])
    expect(seen.handedOver).toBe(true)
  })

  it('take a press inside a modal dialog, and Escape leaves the dialog open', () => {
    expect(seen.inDialog).toEqual(['dialog', 'Filter', true])
  })
})
