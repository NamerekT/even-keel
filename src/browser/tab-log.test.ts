import { describe, expect, it } from 'vitest'
import { isTabLineOf, refusalOf, shownAddress, tabLine } from './tab-log.js'

describe('tab lines', () => {
  it.each([
    ['https://user:pw@a.test:8443/in/x?token=hunter2#access=1', 'https://a.test:8443/in/x'],
    ['http://0123456789abcdef0123456789abcdef.localhost:4000/report.html?a=1', "a session's file /report.html"],
    ['data:text/html,<p>secret</p>', 'data:'],
    ['about:blank', 'about:blank'],
    ['not an address', 'an address that does not read'],
  ])('writes of %s its site and path alone', (raw, shown) => {
    expect(shownAddress(raw)).toBe(shown)
  })

  it('names the project, the task or chat and the tab, in one line without a token in it', () => {
    expect(tabLine({ project: 'p1', task: 'ABC-1' }, 'main', 'https://a.test/?t=hunter2 did not open: no\nmore')).toBe('tab: p1 ABC-1 main: https://a.test/ did not open: no')
    expect(tabLine({ project: 'p1', chat: 'c1' }, 'tab', 'closed by the person')).toBe('tab: p1 c1 tab: closed by the person')
    expect(refusalOf(`${'x'.repeat(500)}`)).toHaveLength(300)
  })

  it('takes a line only for the callers it is given', () => {
    expect(isTabLineOf('tab: p1 ABC-1 main: closed', ['p1/ABC-1'])).toBe(true)
    expect(isTabLineOf('tab: p1 ABC-10 main: closed', ['p1/ABC-1'])).toBe(false)
    expect(isTabLineOf('browser: forged', ['p1/ABC-1'])).toBe(false)
  })
})
