import { describe, expect, it } from 'vitest'
import { closeTab, KEPT_CHATS, NO_TABS, openTab, readTabs, retitle, tabId, writeTabs, type ChatTab, type ChatTabs } from './chatTabs.js'

const file = (ref: string, title = ref): ChatTab => ({ kind: 'file', ref, title })
const page = (ref: string, title = ref): ChatTab => ({ kind: 'page', ref, title })
const opened = (...tabs: ChatTab[]) => tabs.reduce(openTab, NO_TABS)
const refs = (tabs: ChatTabs) => tabs.tabs.map((each) => each.ref)

function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const kept = new Map<string, string>()
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  }
}
const any = () => true

describe('opening a tab', () => {
  it('a new one goes last, becomes the active one and opens the panel', () => {
    const tabs = opened(file('a'), page('b'))
    expect(refs(tabs)).toEqual(['a', 'b'])
    expect(tabs.active).toBe(tabId(page('b')))
    expect(tabs.open).toBe(true)
  })

  it('the same one again goes to its tab, with the new name', () => {
    const tabs = openTab({ ...opened(file('a'), file('b')), open: false }, file('a', 'A renamed'))
    expect(refs(tabs)).toEqual(['a', 'b'])
    expect(tabs.active).toBe(tabId(file('a')))
    expect(tabs.tabs[0]?.title).toBe('A renamed')
    expect(tabs.open).toBe(true)
  })

  it('a page and a file of one address are two tabs', () => {
    expect(opened(file('a'), page('a')).tabs).toHaveLength(2)
  })
})

describe('closing a tab', () => {
  it('the active one gives its place to the next, the last one to the one before it', () => {
    const tabs = { ...opened(file('a'), file('b'), file('c')), active: tabId(file('b')) }
    const next = closeTab(tabs, tabId(file('b')))
    expect(next.active).toBe(tabId(file('c')))
    expect(closeTab(next, tabId(file('c'))).active).toBe(tabId(file('a')))
  })

  it('another one leaves the active one', () => {
    expect(closeTab(opened(file('a'), file('b')), tabId(file('a'))).active).toBe(tabId(file('b')))
  })

  it('the only one closes the panel', () => {
    expect(closeTab(opened(file('a')), tabId(file('a')))).toEqual(NO_TABS)
  })
})

describe('what a tab says of itself', () => {
  const tabs = { ...opened(page('main'), file('b')), open: false }

  it('changes its title and address alone', () => {
    const next = retitle(tabs, tabId(page('main')), { title: 'Cart', url: 'http://localhost:4761/cart' })
    expect(next.tabs[0]).toEqual({ kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' })
    expect({ ...next, tabs: [] }).toEqual({ ...tabs, tabs: [] })
    expect(retitle(next, tabId(page('main')), { title: 'New tab' }).tabs[0]).toEqual({ kind: 'page', ref: 'main', title: 'New tab' })
  })

  it('the same again and a tab closed meanwhile change nothing', () => {
    expect(retitle(tabs, tabId(page('main')), { title: 'main' })).toBe(tabs)
    expect(retitle(tabs, tabId(page('gone')), { title: 'Cart' })).toBe(tabs)
  })
})

describe('tabs kept in the browser', () => {
  it('come back for their chat alone', () => {
    const storage = memory()
    const tabs = opened(file('a'), page('b'))
    writeTabs(storage, 'one', tabs)
    expect(readTabs(storage, 'one', any)).toEqual(tabs)
    expect(readTabs(storage, 'two', any)).toEqual(NO_TABS)
  })

  it('keep the address of a page', () => {
    const storage = memory()
    writeTabs(storage, 'one', opened({ ...page('main'), url: 'http://localhost:4761' }))
    expect(readTabs(storage, 'one', any).tabs[0]?.url).toBe('http://localhost:4761')
  })

  it("keep the file a page shows, through a new title too (BTN-2217)", () => {
    const storage = memory()
    const shown = { ref: 'shared/s-1/call-1/0/report.html', path: '/srv/repo/report.html' }
    const tabs = opened({ ...page('report'), file: shown })
    writeTabs(storage, 'one', retitle(tabs, tabId(page('report')), { title: 'Report' }))
    expect(readTabs(storage, 'one', any).tabs).toEqual([{ kind: 'page', ref: 'report', title: 'Report', file: shown }])
    writeTabs(storage, 'one', opened({ ...page('report'), file: { ref: 'x' } as never }))
    expect(readTabs(storage, 'one', any)).toEqual(NO_TABS)
  })

  it('a kind this page cannot show is left out, and the active tab moves on', () => {
    const storage = memory()
    writeTabs(storage, 'one', opened(file('a'), page('b')))
    const tabs = readTabs(storage, 'one', (kind) => kind === 'file')
    expect(refs(tabs)).toEqual(['a'])
    expect(tabs.active).toBe(tabId(file('a')))
    expect(readTabs(storage, 'one', () => false)).toEqual(NO_TABS)
  })

  it('a chat without tabs is forgotten, and only the last chats are kept', () => {
    const storage = memory()
    for (let n = 0; n <= KEPT_CHATS; n++) writeTabs(storage, `chat-${n}`, opened(file('a')))
    expect(readTabs(storage, 'chat-0', any)).toEqual(NO_TABS)
    expect(readTabs(storage, 'chat-1', any).tabs).toHaveLength(1)
    writeTabs(storage, 'chat-1', NO_TABS)
    expect(readTabs(storage, 'chat-1', any)).toEqual(NO_TABS)
  })

  it('a broken record is no tabs', () => {
    const storage = memory()
    writeTabs(storage, 'one', opened(file('a')))
    const broken = { ...storage, getItem: () => '{"not": "a list"}' }
    expect(readTabs(broken, 'one', any)).toEqual(NO_TABS)
    expect(readTabs({ ...storage, getItem: () => '[{"chat":"one","tabs":[{"kind":"file"}]}]' }, 'one', any)).toEqual(NO_TABS)
    expect(readTabs({ ...storage, getItem: () => { throw new Error('blocked') } }, 'one', any)).toEqual(NO_TABS)
  })
})
