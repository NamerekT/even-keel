import { describe, expect, it } from 'vitest'
import { PUSH_TEXT_LIMIT, pushNoteOf, pushOf, pushTextOf } from './push.js'

describe('pushTextOf', () => {
  it('keeps a short text as it is, flattened', () => {
    expect(pushTextOf('  Tests are green.\n\nWaiting for review  ')).toBe('Tests are green. Waiting for review')
  })

  it('cuts a long text at a word boundary with an ellipsis', () => {
    const words = Array.from({ length: 80 }, (_, index) => `word${index}`).join(' ')
    const cut = pushTextOf(words)
    expect(cut.length).toBeLessThanOrEqual(PUSH_TEXT_LIMIT)
    expect(cut.endsWith('…')).toBe(true)
    expect(words.startsWith(cut.slice(0, -1))).toBe(true)
    expect(words[cut.length - 1]).toBe(' ')
  })

  it('cuts a text of one long word inside it', () => {
    const cut = pushTextOf('x'.repeat(500))
    expect(cut).toBe(`${'x'.repeat(PUSH_TEXT_LIMIT - 1)}…`)
  })

  it('keeps a text of exactly the limit whole', () => {
    const text = 'y'.repeat(PUSH_TEXT_LIMIT)
    expect(pushTextOf(text)).toBe(text)
  })
})

describe('pushOf', () => {
  it('takes the message of a PushNotification call', () => {
    expect(pushOf('PushNotification', { message: 'Done' }, 'toolu_1', '2026-12-09T10:00:00.000Z')).toEqual({ id: 'toolu_1', at: '2026-12-09T10:00:00.000Z', text: 'Done' })
  })

  it('is null for another tool, an empty message or no id', () => {
    expect(pushOf('Bash', { message: 'Done' }, 'toolu_1', '')).toBeNull()
    expect(pushOf('PushNotification', { message: '  ' }, 'toolu_1', '')).toBeNull()
    expect(pushOf('PushNotification', { message: 3 }, 'toolu_1', '')).toBeNull()
    expect(pushOf('PushNotification', { message: 'Done' }, undefined, '')).toBeNull()
  })
})

describe('pushNoteOf (BTN-2059)', () => {
  it('tells the model after its PushNotification call that Even Keel carries it on', () => {
    const note = pushNoteOf('PostToolUse', 'PushNotification')
    expect(note).toContain('Even Keel')
    expect(note).toContain('Mobile push not sent')
  })

  it('says nothing before the call, after another tool or with no tool named', () => {
    expect(pushNoteOf('PreToolUse', 'PushNotification')).toBeNull()
    expect(pushNoteOf('PostToolUse', 'Bash')).toBeNull()
    expect(pushNoteOf('PostToolUse', null)).toBeNull()
  })
})
