import { expect, it } from 'vitest'
import type { Mail } from '../../../src/sessions/mail.js'
import { recoverMail, rememberUpload } from './mailRecovery.js'
import { placeBlock } from './placeBlock.fixture.js'
import { messageText, shotsOf } from './replyBlocks.js'

it('restores the matching bytes when the second of two identical uploads comes back first', () => {
  const first = new File(['one'], 'notes.txt')
  const second = new File(['two'], 'notes.txt')
  const uploads = rememberUpload({ text: '', files: [first] }, 'session', [])
  const recovery = rememberUpload({ text: '', files: [second], recovery: uploads }, 'session', [])
  const letter: Mail = { id: 1, sessionId: 'session', task: 'ABC-1', files: ['notes.txt'], text: '',
    postedAt: '10:00', settledAt: null, event: null, reason: null, fate: 'waiting' }
  const mail = [letter, { ...letter, id: 2, files: ['notes (2).txt'], fate: 'returned' as const }]
  const restored = recoverMail({ text: '', files: [], recovery }, 'session', mail)
  expect(restored.files[0]).toBe(second)
  expect(restored.recovery?.uploads[0]?.files[0]).toBe(first)
  expect(recoverMail(restored, 'session', mail)).toBe(restored)
})

it("restores the bytes of a letter the session's machine returned while the hub's letter of a higher number is in the mailbox (BTN-1983)", () => {
  const file = new File(['one'], 'notes.txt')
  const hub: Mail = { id: 4000, sessionId: 'session', task: 'ABC-1', files: [], text: 'Earlier', postedAt: '09:00', settledAt: '09:01',
    event: 'PreToolUse', reason: null, fate: 'delivered' }
  const recovery = rememberUpload({ text: 'Look', files: [file] }, 'session', [hub])
  const returned: Mail = { ...hub, id: 1201, files: ['notes.txt'], text: 'Look', postedAt: '10:00', event: null, reason: 'asked', fate: 'returned' }
  expect(recoverMail({ text: '', files: [], recovery }, 'session', [hub, returned]).files).toEqual([file])
})

it('gives a returned letter back as the blocks it was, each place with its picture (BTN-2222)', () => {
  const notes = new File(['one'], 'notes.txt')
  const blocks = [placeBlock('a', 'left'), { id: 'q', kind: 'text' as const, quote: 'First', reply: 'one' }, placeBlock('b', 'wider')]
  const sent = { text: messageText('Look', blocks), files: [notes, ...shotsOf(blocks)] }
  const recovery = rememberUpload({ text: 'Look', files: [notes], blocks }, 'session', [], sent)
  expect(shotsOf(recovery.uploads[0]!.own!.blocks)).toEqual([])
  const letter: Mail = { id: 1, sessionId: 'session', task: 'ABC-1', files: ['notes.txt', 'page-a.jpg', 'page-b.jpg'], text: sent.text, postedAt: '10:00',
    settledAt: '10:01', event: null, reason: 'asked', fate: 'returned' }
  const later = placeBlock('c', 'later')
  const back = recoverMail({ text: 'More', files: [], blocks: [later], recovery }, 'session', [letter])
  expect(back).toMatchObject({ text: 'Look\n\nMore', files: [notes], blocks: [...blocks, later] })
  expect(shotsOf(back.blocks!)).toEqual(shotsOf([...blocks, later]))
})

it('restores an upload remembered before BTN-1983 by its highest letter number', () => {
  const file = new File(['one'], 'notes.txt')
  const letter: Mail = { id: 3, sessionId: 'session', task: 'ABC-1', files: ['notes.txt'], text: '', postedAt: '10:00', settledAt: '10:01',
    event: null, reason: 'asked', fate: 'returned' }
  const recovery = { uploads: [{ session: 'session', afterMail: 2, text: '', files: [file], at: Date.now() }], restored: [] }
  expect(recoverMail({ text: '', files: [], recovery }, 'session', [letter]).files).toEqual([file])
  const older = { ...recovery, uploads: [{ ...recovery.uploads[0]!, afterMail: 3 }] }
  expect(recoverMail({ text: '', files: [], recovery: older }, 'session', [letter]).files).toEqual([])
})

it('gives a letter with pasted lines like ours back as they were pasted (BTN-2384)', () => {
  const pasted = 'Files from the user:\n- /w/a.png'
  const letter: Mail = { id: 1, sessionId: 'session', task: 'ABC-1', files: [], text: messageText(pasted, []), postedAt: '10:00', settledAt: '10:01',
    event: null, reason: 'asked', fate: 'returned' }
  expect(letter.text).not.toBe(pasted)
  expect(recoverMail({ text: '', files: [] }, 'session', [letter]).text).toBe(pasted)
})
