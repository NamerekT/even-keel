import { expect, it } from 'vitest'
import { noteParts, PERSONS_TAB, plainNotes } from '../../../src/sessions/page-note.js'
import { quoteParts } from './chatQuote.js'
import { mediaBlock, placeBlock } from './placeBlock.fixture.js'
import { blocksOf, messageText, numbersOf, shotsOf, withoutShots, withShots, type ReplyBlock } from './replyBlocks.js'

const block = (quote: string, reply: string, id = quote): ReplyBlock => ({ id, kind: 'text', quote, reply })

it('sends the text as it is while there are no blocks', () => {
  expect(messageText('  As typed \n', [])).toBe('  As typed \n')
})

it('puts the common text first, then the blocks in their order, each reply under its quote', () => {
  expect(messageText('All in one edit.\n', [block('The counter is late', 'why not at once?'), block('Hide the button', ' better grey ')])).toBe(
    'All in one edit.\n\n> The counter is late\n\nwhy not at once?\n\n> Hide the button\n\nbetter grey',
  )
})

it('sends the blocks alone under an empty field', () => {
  expect(messageText(' \n', [block('First', 'one'), block('Second', 'two')])).toBe('> First\n\none\n\n> Second\n\ntwo')
})

it('marks each line of a quote of several paragraphs', () => {
  expect(messageText('', [block('First point.\n\n- a\n- b', 'yes')])).toBe('> First point.\n>\n> - a\n> - b\n\nyes')
})

it('gives a quote alone for an empty reply, still a quote of its own in the feed', () => {
  const text = messageText('', [block('First', ''), block('Second', '  ')])
  expect(text).toBe('> First\n\n> Second')
  expect(quoteParts(text)).toEqual([{ quote: true, text: 'First' }, { quote: true, text: 'Second' }])
})

it('reads back only whole blocks of a stored draft', () => {
  const whole = { ...block('First', 'one'), place: { at: '2026-12-22T10:00:00.000Z', start: 4 } }
  expect(blocksOf([whole, { id: 'x' }, null, { ...block('Second', 'two'), place: 'gone' }])).toEqual([whole, block('Second', 'two')])
  expect(blocksOf(undefined)).toEqual([])
  expect(blocksOf('text')).toEqual([])
})

const heads = (blocks: ReplyBlock[]) => noteParts(messageText('', blocks)).flatMap((part) => ('note' in part ? [part.note] : []))

it('numbers the places alone, in the order of the blocks, anew once one is gone', () => {
  const blocks = [placeBlock('a', 'left'), block('First', 'one'), placeBlock('b', 'wider', false), placeBlock('c', '')]
  expect([...numbersOf(blocks)]).toEqual([['a', 1], ['b', 2], ['c', 3]])
  expect([...numbersOf(blocks.slice(1))]).toEqual([['b', 1], ['c', 2]])
  expect(heads(blocks)).toMatchObject([{ n: 1, shot: 'page-a.jpg', of: 'Pay' }, { n: 2, shot: null }, { n: 3, shot: 'page-c.jpg' }])
})

it('sends the places and the replies to the text in one order', () => {
  const text = messageText('Do it', [placeBlock('a', 'left'), block('First', 'one'), placeBlock('b', 'wider')])
  expect(plainNotes(text)).toBe('Do it\n\n[1] left\n\n> First\n\none\n\n[2] wider')
})

it("tells the agent that a tab of the person's desktop app is out of its reach", () => {
  const block = placeBlock('a', 'left')
  expect(messageText('', [block])).not.toContain(PERSONS_TAB)
  const text = messageText('', [{ ...block, tab: { ...block.tab, ref: 'app:0f3a' } }])
  expect(text).toContain(PERSONS_TAB)
  expect(text).not.toContain('app:0f3a')
  expect(noteParts(text)).toMatchObject([{ note: { n: 1 } }, {}])
})

it('takes the pictures out of the blocks and finds them again by name', () => {
  const blocks = [placeBlock('a', 'left'), block('First', 'one'), placeBlock('b', 'wider')]
  const other = new File(['x'], 'notes.txt')
  const bare = withoutShots(blocks)
  expect(shotsOf(bare)).toEqual([])
  const found = withShots(bare, [shotsOf(blocks)[1]!, other, shotsOf(blocks)[0]!])
  expect(shotsOf(found.blocks)).toEqual(shotsOf(blocks))
  expect(found.rest).toEqual([other])
})

it('reads a place back only with its anchor whole, its picture only as a file', () => {
  const whole = placeBlock('a', 'left')
  expect(blocksOf([whole])).toEqual([whole])
  expect(blocksOf([{ ...whole, shot: {} }])).toEqual([placeBlock('a', 'left', false)])
  expect(blocksOf([{ ...whole, on: { ...whole.on, anchor: null } }, { ...whole, tab: undefined }])).toEqual([])
})

it('numbers the areas of pictures and videos among the places of pages (BTN-2388)', () => {
  const blocks = [placeBlock('a', 'left'), mediaBlock('b', 'darker'), block('First', 'one'), mediaBlock('c', 'too fast', 4)]
  expect(heads(blocks)).toEqual([{ n: 1, shot: 'page-a.jpg', of: 'Pay' }, { n: 2, shot: 'area-b.jpg', of: 'cart.png' }, { n: 3, shot: 'area-c.jpg', of: 'motion.webm' }])
  expect(plainNotes(messageText('', blocks))).toBe('[1] left\n\n[2] darker\n\n> First\n\none\n\n[3] too fast')
})

it('finds the pieces of pictures again by name', () => {
  const blocks = [mediaBlock('b', 'darker'), placeBlock('a', 'left')]
  const found = withShots(withoutShots(blocks), shotsOf(blocks).toReversed())
  expect(found).toEqual({ blocks, rest: [] })
})

it('reads an area back only with its picture among those of its tab, one of a video with its moment', () => {
  const [picture, film] = [mediaBlock('a', 'darker'), mediaBlock('b', 'too fast', 4)]
  expect(blocksOf([picture, film])).toEqual([picture, film])
  expect(blocksOf([
    { ...picture, tab: { ...picture.tab, media: [] } },
    { ...picture, tab: { ...picture.tab, media: film.tab.media } },
    { ...picture, on: { ...picture.on, box: { x: 1 } } },
    { ...film, on: { ...film.on, at: undefined } },
  ])).toEqual([])
})
