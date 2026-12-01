import { expect, it } from 'vitest'
import type { Mail } from '../../../src/sessions/mail.js'
import { recoverMail, rememberUpload } from './mailRecovery.js'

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

it('restores an upload remembered before BTN-1983 by its highest letter number', () => {
  const file = new File(['one'], 'notes.txt')
  const letter: Mail = { id: 3, sessionId: 'session', task: 'ABC-1', files: ['notes.txt'], text: '', postedAt: '10:00', settledAt: '10:01',
    event: null, reason: 'asked', fate: 'returned' }
  const recovery = { uploads: [{ session: 'session', afterMail: 2, text: '', files: [file], at: Date.now() }], restored: [] }
  expect(recoverMail({ text: '', files: [], recovery }, 'session', [letter]).files).toEqual([file])
  const older = { ...recovery, uploads: [{ ...recovery.uploads[0]!, afterMail: 3 }] }
  expect(recoverMail({ text: '', files: [], recovery: older }, 'session', [letter]).files).toEqual([])
})
