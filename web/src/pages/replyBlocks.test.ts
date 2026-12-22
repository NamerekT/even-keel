import { expect, it } from 'vitest'
import { quoteParts } from './chatQuote.js'
import { blocksOf, messageText, type ReplyBlock } from './replyBlocks.js'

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
