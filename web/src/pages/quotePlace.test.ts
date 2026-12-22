// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { findQuote, placeOf } from './quotePlace.js'

let list: HTMLElement

beforeEach(() => {
  list = document.createElement('div')
  list.innerHTML = `<ol>
    <li data-at="10:00"><time style="user-select: none">now</time><p>Run the <b>tests</b> first.</p><p>Then run the tests again.</p></li>
    <li data-at="10:05"><p>The counter is late.</p></li>
    <li data-at="10:09"><p>Run the tests</p></li>
  </ol>`
  document.body.replaceChildren(list)
})

const text = (index: number) => {
  const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) if (walker.currentNode.textContent!.trim() !== '') nodes.push(walker.currentNode as Text)
  return nodes[index]!
}
const range = (from: Text, start: number, to: Text, end: number) => {
  const made = document.createRange()
  made.setStart(from, start)
  made.setEnd(to, end)
  return made
}

it('tells a place by its entry and the characters before it there, without the page\'s own words', () => {
  expect(placeOf(range(text(1), 4, text(2), 5), list)).toEqual({ at: '10:00', start: 3 })
  expect(placeOf(range(text(4), 9, text(4), 18), list)).toEqual({ at: '10:00', start: 24 })
  expect(placeOf(document.createRange(), list)).toBeUndefined()
})

it('finds the quote again across the marks inside it, the nearest of several', () => {
  const near = findQuote(list, 'the tests', { at: '10:00', start: 3 }, false)!
  expect([near.startContainer, near.startOffset, near.endContainer, near.endOffset]).toEqual([text(1), 4, text(2), 5])
  const far = findQuote(list, 'the tests', { at: '10:00', start: 23 }, false)!
  expect([far.startContainer, far.startOffset]).toEqual([text(4), 9])
})

it('finds a quote of several entries by where it starts', () => {
  const found = findQuote(list, 'tests again.\n\nThe counter', { at: '10:00', start: 26 }, false)!
  expect([found.startContainer, found.endContainer, found.endOffset]).toEqual([text(4), text(5), 11])
})

it('looks through the whole feed only when asked, and only for words that stand there once', () => {
  const gone = { at: '09:00', start: 0 }
  expect(findQuote(list, 'counter is late', gone, false)).toBeNull()
  expect(findQuote(list, 'counter is late', gone, true)!.startContainer).toBe(text(5))
  expect(findQuote(list, 'Run the tests', gone, true)).toBeNull()
  expect(findQuote(list, 'never said', undefined, true)).toBeNull()
})
