import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatTab } from './chatTabs.js'
import { canReopen, forgetOpened, isAgents, markSent, openedFile, openedTab, openedUrl, sentAs } from './openedFiles.js'

const INBOX = '/srv/repo/.temp/inbox/'
const made = (name: string) => {
  const file = new File(['x'], name)
  const tab = openedTab(file)!
  return { file, tab, as: (...named: string[]) => sentAs(tab.ref, 's-1', named) }
}
const revoked = vi.fn()

beforeEach(() => {
  revoked.mockReset()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:1')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoked)
})

describe("a file from the person's device (BTN-2382)", () => {
  it('opens as what the page can show, two of one name as two tabs, and any other not at all', () => {
    expect([made('a.md').tab.kind, made('a.png').tab.kind, made('a.webm').tab.media?.[0]?.kind]).toEqual(['file', 'media', 'video'])
    expect(made('a.md').tab.ref).not.toBe(made('a.md').tab.ref)
    expect(openedTab(new File(['x'], 'a.xlsx'))).toBeNull()
  })

  it('is let go with its tab', () => {
    const { file, tab } = made('a.png')
    expect([openedFile(tab.ref), openedUrl(tab.ref)]).toEqual([file, 'blob:1'])
    forgetOpened(tab.ref)
    expect([openedFile(tab.ref), openedUrl(tab.ref)]).toEqual([null, null])
    expect(revoked).toHaveBeenCalledWith('blob:1')
  })

  it('comes back after a reload only once it was sent', () => {
    const { tab } = made('a.md')
    expect(canReopen(tab)).toBe(true)
    forgetOpened(tab.ref)
    expect(canReopen(tab)).toBe(false)
    expect(canReopen({ ...tab, file: { ref: 'sent/s-1/a.md', path: `${INBOX}a.md` } })).toBe(true)
    const picture: ChatTab = { kind: 'media', ref: 'local/9/a.png', title: 'a.png', media: [{ kind: 'image', name: 'a.png', ref: 's-1/sent:a.png', from: 'sent/s-1/a.png' }] }
    expect(canReopen(picture)).toBe(true)
  })
})

it('is told of to the agent only with the message that brings it, and after', () => {
  const { file, tab } = made('a.md')
  expect([isAgents(tab, []), isAgents(tab, [new File(['x'], 'a.md')]), isAgents(tab, [file])]).toEqual([false, false, true])
  markSent([file], true)
  expect(isAgents(tab, [])).toBe(true)
  markSent([file], false)
  expect(isAgents(tab, [])).toBe(false)
  expect(isAgents({ kind: 'page', ref: 'main', title: 'Cart' }, [])).toBe(true)
})

describe('what the feed calls it', () => {
  it('is told after the send alone: the name first, the whole path last', () => {
    const { file, as } = made('a.md')
    expect(as('a.md')).toBeNull()
    markSent([file], true)
    expect(as('a.md')).toBeNull()
    expect(as('a.md', 'a.md')).toBe('a.md')
    expect(as('a.md', `${INBOX}a (2).md`)).toBe(`${INBOX}a (2).md`)
    expect(as('a.md', `${INBOX}a (2).md`)).toBeNull()
  })

  it('waits for the next send after a refused one', () => {
    const { file, as } = made('a.md')
    expect(as()).toBeNull()
    markSent([file], true)
    markSent([file], false)
    expect(as('a.md')).toBeNull()
    markSent([file], true)
    expect(as(`${INBOX}a.md`)).toBe(`${INBOX}a.md`)
  })

  it('is not told of another file sent', () => {
    const { as } = made('a.md')
    as()
    markSent([new File(['x'], 'a.md')], true)
    expect(as(`${INBOX}a.md`)).toBeNull()
  })
})
