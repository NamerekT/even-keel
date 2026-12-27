import { describe, expect, it } from 'vitest'
import { pageCallOf } from './page-call.js'
import { callFacts } from './transcript.js'

describe('pageCallOf', () => {
  it("knows the browser's tools by the names every agent gives them", () => {
    for (const name of ['mcp__plugin_browser_browser__tab_open', 'mcp__browser__tab_open', 'plugin_browser_browser_tab_open', 'browser.tab_open', 'plugin_browser_browser-tab_open']) {
      expect(pageCallOf(name, { url: 'http://localhost:4761/cart' })).toEqual({ does: 'open', tab: 'main', url: 'http://localhost:4761/cart' })
    }
    for (const name of ['Read', 'mcp__other__tab_open', 'mcp__plugin_browser_browser__tab_opened', 'tab_open']) expect(pageCallOf(name, {})).toBeUndefined()
  })

  it('tells the kinds of the steps and nothing of what was typed', () => {
    const steps = [{ do: 'type', on: 'e4', text: 'my password' }, { do: 'click', on: 'e5' }, 'broken', { do: 7 }]
    const call = pageCallOf('mcp__plugin_browser_browser__tab_act', { tab: 'stand 2', steps })
    expect(call).toEqual({ does: 'act', tab: 'stand 2', steps: ['type', 'click'] })
    expect(JSON.stringify(call)).not.toContain('password')
  })

  it('names the file a tab was opened from, whose address ends with the tab (BTN-2566)', () => {
    const open = (input: Record<string, unknown>) => pageCallOf('mcp__browser__tab_open', input)
    expect(open({ file: ' out/report.html ' })).toEqual({ does: 'open', tab: 'main', file: 'out/report.html' })
    expect(open({ file: 'a.html', url: 'http://localhost/' })).toEqual({ does: 'open', tab: 'main', url: 'http://localhost/' })
    expect(open({ file: '' })).toEqual({ does: 'open', tab: 'main' })
  })

  it('stands in the line of the call', () => {
    expect(callFacts('mcp__plugin_browser_browser__tab_close', { tab: 'cart' }, undefined)).toMatchObject({ page: { does: 'close', tab: 'cart' } })
    expect(callFacts('Read', { file_path: 'a.ts' }, undefined)).not.toHaveProperty('page')
  })
})
