import { describe, expect, it } from 'vitest'
import { addTab, closeTab, findTab, KEPT_CHATS, moveTab, NO_TABS, openTab, readTabs, retitle, startTab, swapTab, tabId, writeTabs, type ChatTab, type ChatTabs } from './chatTabs.js'

const file = (ref: string, title = ref): ChatTab => ({ kind: 'file', ref, title })
const page = (ref: string, title = ref): ChatTab => ({ kind: 'page', ref, title })
const picture: ChatTab = { kind: 'media', ref: 's-1/sent:shot.png', title: 'shot.png', media: [{ kind: 'image', name: 'shot.png', ref: 's-1/sent:shot.png', from: 'sent/s-1/shot.png' }] }
const opened = (...tabs: ChatTab[]) => tabs.reduce((now, tab) => openTab(now, tab), NO_TABS)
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

  it('a new one dropped between two goes there, and one already open keeps its place (BTN-2387)', () => {
    const tabs = openTab(opened(file('a'), file('b')), file('c'), 1)
    expect(refs(tabs)).toEqual(['a', 'c', 'b'])
    expect(tabs.active).toBe(tabId(file('c')))
    expect(refs(openTab(tabs, file('b'), 0))).toEqual(['a', 'c', 'b'])
  })

  it('a group of pictures opened again only grows (BTN-2388)', () => {
    const group = (count: number): ChatTab => ({ ...picture, title: `${count} pictures`, media: Array.from({ length: count }, (_, index) => ({ ...picture.media![0]!, ref: `s-1/${index}` })) })
    const three = opened(group(3), file('a'))
    expect(openTab(three, group(2))).toEqual({ ...three, active: tabId(picture) })
    expect(openTab(three, group(5)).tabs[0]).toEqual(group(5))
  })

  it('a page and a file of one address are two tabs', () => {
    expect(opened(file('a'), page('a')).tabs).toHaveLength(2)
  })

  it('one that takes the place of another stands where it stood, with the view as it was (BTN-2476)', () => {
    const now = opened(file('a'), file('b'), file('c'))
    const behind = swapTab(now, tabId(file('a')), page('a'))
    expect([refs(behind), behind.tabs[0]!.kind, behind.active]).toEqual([['a', 'b', 'c'], 'page', tabId(file('c'))])
    expect(swapTab(now, tabId(file('c')), page('c')).active).toBe(tabId(page('c')))
    expect(swapTab(now, tabId(file('gone')), page('gone'))).toBe(now)
    const twice = swapTab(opened(page('a'), file('a')), tabId(file('a')), page('a'))
    expect([twice.tabs, twice.active]).toEqual([[page('a')], tabId(page('a'))])
  })

  it('one added quietly goes last and leaves the view, and one already there as it is (BTN-2390)', () => {
    const now = { ...opened(file('a'), page('b')), active: tabId(file('a')), open: false }
    const tabs = addTab(now, page('c'))
    expect(refs(tabs)).toEqual(['a', 'b', 'c'])
    expect([tabs.active, tabs.open]).toEqual([tabId(file('a')), false])
    expect(addTab(tabs, page('b', 'B renamed'))).toBe(tabs)
  })
})

describe('moving a tab (BTN-2720)', () => {
  const now = opened(file('a'), file('b'), file('c'))

  it('takes the new place and leaves the one on view', () => {
    const moved = moveTab(now, tabId(file('a')), 2)
    expect(refs(moved)).toEqual(['b', 'c', 'a'])
    expect(moved.active).toBe(now.active)
  })

  it.each([
    ['one that is gone', 'z', 0],
    ['to its own place', 'a', 0],
    ['past the first', 'a', -1],
    ['past the last', 'c', 3],
  ])('does nothing with %s', (_, ref, to) => {
    expect(moveTab(now, tabId(file(ref)), to)).toBe(now)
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

describe('the start screen (BTN-2382)', () => {
  const start = tabId(file('b'))

  it('comes over the tabs, which stay, and a tab opened from it takes its place', () => {
    const now = startTab(opened(file('a'), file('b')))
    expect([refs(now), now.active, now.open]).toEqual([['a', 'b'], null, true])
    expect(openTab(now, page('c')).active).toBe(tabId(page('c')))
  })

  it('stays on view as a tab beside it is closed, the last one too, and as one is added quietly', () => {
    const now = startTab(opened(file('b')))
    expect(closeTab(now, start)).toEqual({ tabs: [], active: null, open: true })
    expect(addTab(now, page('c'))).toMatchObject({ active: null, open: true })
    expect(addTab(startTab(NO_TABS), page('c')).active).toBeNull()
    // A shut panel opens on the tab that came, not on the start screen.
    expect(addTab(NO_TABS, page('c'))).toMatchObject({ active: tabId(page('c')), open: false })
  })

  it('is remembered open, with and without tabs, and forgotten once shut with none', () => {
    const storage = memory()
    for (const now of [startTab(NO_TABS), startTab(opened(file('a')))]) {
      writeTabs(storage, 'one', now)
      expect(readTabs(storage, 'one', any)).toEqual(now)
    }
    writeTabs(storage, 'one', { ...startTab(NO_TABS), open: false })
    expect(storage.getItem('even-keel.chat.tabs')).toBeNull()
  })

  it('does not come in place of tabs that cannot be shown any more', () => {
    const storage = memory()
    writeTabs(storage, 'one', opened(file('a')))
    expect(readTabs(storage, 'one', () => false)).toEqual(NO_TABS)
    writeTabs(storage, 'one', startTab(opened(file('a'))))
    expect(readTabs(storage, 'one', () => false)).toEqual({ tabs: [], active: null, open: true })
  })
})

it("goes to the tab a picture was opened in from the person's device, once the feed has it (BTN-2382)", () => {
  const own: ChatTab = { ...picture, ref: 'local/1/shot.png' }
  const tabs = opened(own, file('a'))
  expect(findTab(tabs.tabs, picture)).toBe(own)
  const next = openTab(tabs, picture)
  expect([refs(next), next.active]).toEqual([['local/1/shot.png', 'a'], tabId(own)])
  // A group that has the picture among others is a tab of its own.
  expect(findTab(tabs.tabs, { ...picture, ref: 'group/1', media: [...picture.media!, { ...picture.media![0]!, ref: 's-1/2' }] })).toBeUndefined()
})

describe('what a tab says of itself', () => {
  const tabs = { ...opened(page('main'), file('b')), open: false }

  it('changes its title and address alone', () => {
    const next = retitle(tabs, tabId(page('main')), { title: 'Cart', url: 'http://localhost:4761/cart' })
    expect(next.tabs[0]).toEqual({ kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' })
    expect({ ...next, tabs: [] }).toEqual({ ...tabs, tabs: [] })
    expect(retitle(next, tabId(page('main')), { title: 'New tab' }).tabs[0]).toEqual({ kind: 'page', ref: 'main', title: 'New tab' })
  })

  it('keeps the pictures of a tab that tells only its title, and takes new ones (BTN-2387)', () => {
    const now = opened(picture)
    const id = tabId(picture)
    expect(retitle(now, id, { title: 'after.png' }).tabs[0]?.media).toEqual(picture.media)
    const media = [{ ...picture.media![0]!, from: 'image/s-1/call-2/0' }]
    expect(retitle(now, id, { title: picture.title, media }).tabs[0]?.media).toEqual(media)
    expect(retitle(now, id, { title: picture.title, media: picture.media })).toBe(now)
  })

  it('the same again and a tab closed meanwhile change nothing', () => {
    expect(retitle(tabs, tabId(page('main')), { title: 'main' })).toBe(tabs)
    expect(retitle(tabs, tabId(page('gone')), { title: 'Cart' })).toBe(tabs)
  })
})

describe('tabs kept in the browser', () => {
  it('bring a picture back with its address, and not one with none (BTN-2387)', () => {
    const storage = memory()
    writeTabs(storage, 'one', opened(picture))
    writeTabs(storage, 'two', opened({ ...picture, media: [] }))
    expect(readTabs(storage, 'one', any).tabs).toEqual([picture])
    expect(readTabs(storage, 'two', any)).toEqual(NO_TABS)
  })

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
    const tabs = readTabs(storage, 'one', ({ kind }) => kind === 'file')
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
