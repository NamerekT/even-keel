import { beforeEach, expect, it } from 'vitest'
import { withoutOpenTab } from '../../../src/sessions/quote-note.js'
import type { ChatTab } from './chatTabs.js'
import { openTabNote, openTabWords } from './openTabNote.js'

const FILE: ChatTab = { kind: 'file', ref: 'shared/s-1/c/0/side.md', title: 'side.md', path: '/srv/repo/docs/side.md' }
const PAGE: ChatTab = { kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' }

let kept: Map<string, string>
let store: Pick<Storage, 'getItem' | 'setItem'>
beforeEach(() => {
  kept = new Map()
  store = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }
})

/** A message that reached the agent; true — it told of the tab. */
const goes = (tab: ChatTab | null, { to = 'chat', anew = false, text = 'Fix it' } = {}): boolean => {
  const note = openTabNote(to, tab, anew, store)
  const line = note.line(text)
  expect(withoutOpenTab(line)).toBe(text)
  note.told()
  return line !== text
}

it('tells of a tab once, and again only when it is another one', () => {
  expect([goes(FILE), goes(FILE), goes(PAGE), goes(PAGE), goes(FILE)]).toEqual([true, false, true, false, true])
})

const at = (url: string): ChatTab => ({ ...PAGE, url })

it('tells of a tab again when it holds another page, a place within the page aside (BTN-2723)', () => {
  const pay = 'http://localhost:4761/pay'
  expect([goes(PAGE), goes(at(pay)), goes(at(pay)), goes(at(`${pay}#total`)), goes(at(`${pay}?step=2`)), goes(PAGE)]).toEqual([true, true, false, false, true, true])
})

const OPENED = { ref: 'r', path: '/srv/repo/out/b.html' }
const onFile = (url: string): ChatTab => ({ ...at(url), file: OPENED })

it('takes a file in a page of the browser for the same one at any address of a file (BTN-2723)', () => {
  expect([goes(onFile('http://a.localhost:4000/b.html')), goes(onFile('http://b.localhost:4000/b.html'))]).toEqual([true, false])
})

it('tells of the tab as a page once it is moved off its file, and of the file again once it is back (BTN-2738)', () => {
  const file = onFile('http://a.localhost:4000/b.html')
  const away = onFile('https://example.com/docs')
  expect([goes(file), goes(away), goes(away), goes(onFile('https://example.com/other')), goes(file)]).toEqual([true, true, false, true, true])
})

it('takes another file of the folder, reached by a link, for a page (BTN-2813)', () => {
  const file = onFile('http://a.localhost:4000/b.html')
  const beside = onFile('http://a.localhost:4000/c.html')
  expect([goes(file), goes(beside), goes(beside), goes(file)]).toEqual([true, true, false, true])
  expect(openTabWords(beside)).toBe('the page "Cart", http://a.localhost:4000/c.html, tab main of your browser')
  expect(openTabWords(onFile('http://a.localhost:4000/old/b.html'))).toContain('the page')
})

it('knows the file by an encoded address and a Windows path (BTN-2813)', () => {
  const file = { ref: 'r', path: 'D:\\out\\My Report #1.html' }
  expect(openTabWords({ ...at('http://a.localhost:4000/My%20Report%20%231.html#total'), file })).toBe(`the file ${file.path}`)
})

it('says nothing with the panel shut, and does not repeat the tab once it is open again', () => {
  expect([goes(null), goes(FILE), goes(null), goes(FILE)]).toEqual([false, true, false, false])
})

it('tells each chat for itself, and a new session anew', () => {
  expect([goes(FILE), goes(FILE, { to: 'other' }), goes(FILE, { anew: true }), goes(FILE)]).toEqual([true, true, true, false])
  const note = openTabNote('chat', PAGE, true, store)
  note.line('Go on')
  note.told('renewed')
  expect([goes(PAGE, { to: 'renewed' }), goes(PAGE)]).toEqual([false, true])
})

it('leaves a command and a message of files alone as they are, the tab still to be told of', () => {
  expect([goes(FILE, { text: '/compact' }), goes(FILE, { text: '  ' }), goes(FILE)]).toEqual([false, false, true])
})

it('tells of it again after a message that did not go out', () => {
  openTabNote('chat', FILE, false, store).line('Lost')
  expect(goes(FILE)).toBe(true)
})

it('works with a store that is broken or shut', () => {
  kept.set('even-keel.chat.openTab', '{"not": "a list"')
  expect([goes(FILE), goes(FILE)]).toEqual([true, false])
  const shut = openTabNote('chat', FILE, false, { getItem: () => { throw new Error('shut') }, setItem: () => { throw new Error('shut') } })
  expect(shut.line('Fix it')).not.toBe('Fix it')
  expect(() => shut.told()).not.toThrow()
})

it('names a tab as the agent knows it', () => {
  expect(openTabWords(FILE)).toBe('the file /srv/repo/docs/side.md')
  expect(openTabWords({ kind: 'file', ref: FILE.ref, title: 'side.md' })).toBe('the file side.md')
  expect(openTabWords(PAGE)).toBe('the page "Cart", http://localhost:4761/cart, tab main of your browser')
  // A file just put into a page of the browser has no address yet.
  expect(openTabWords({ kind: 'page', ref: 'tab', title: 'b.html', file: OPENED })).toBe('the file /srv/repo/out/b.html')
  expect(openTabWords(onFile('http://a.localhost:4000/b.html'))).toBe('the file /srv/repo/out/b.html')
  expect(openTabWords(onFile('https://example.com/docs'))).toBe('the page "Cart", https://example.com/docs, tab main of your browser')
  const one = { kind: 'image' as const, name: 'cart.png', ref: 'i1', from: 'of/cart.png' }
  expect(openTabWords({ kind: 'media', ref: 'i1', title: 'cart.png', media: [one] })).toBe('the picture cart.png')
  expect(openTabWords({ kind: 'media', ref: 'g', title: '4', media: [1, 2, 3, 4].map((n) => ({ ...one, name: `${n}.png` })) })).toBe('4 pictures: 1.png, 2.png, 3.png…')
})

it('names a tab the person opened in the desktop app as any tab of the session (BTN-2473)', () => {
  const words = openTabWords({ kind: 'page', ref: 'tab-2', app: true, title: 'Inbox', url: 'https://mail.example.com/u/0' })
  expect(words).toBe('the page "Inbox", https://mail.example.com/u/0, tab tab-2 of your browser')
})
