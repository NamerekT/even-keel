import { describe, expect, it } from 'vitest'
import { liveOffUntil, LiveText } from './liveText.js'

describe('LiveText', () => {
  it('replaces the open phrase each time and keeps the ready ones', () => {
    const text = new LiveText('Fix this:')
    expect(text.interim('open')).toBe('Fix this: open')
    expect(text.interim('Open the work')).toBe('Fix this: Open the work')
    expect(text.final('Open the worktree.')).toBe('Fix this: Open the worktree.')
    expect(text.interim('and merge')).toBe('Fix this: Open the worktree. and merge')
  })

  it('keeps an edit before the open phrase and goes on with the phrase', () => {
    const text = new LiveText('')
    text.final('One.')
    text.interim('two')
    text.edited('Number one. two')
    expect(text.interim('two three')).toBe('Number one. two three')
  })

  it('after an edit inside the open phrase writes only what is said later, not the phrase again', () => {
    const text = new LiveText('')
    text.interim('open the work tree')
    text.edited('open the worktree')
    expect(text.interim('open the work tree')).toBe('open the worktree')
    expect(text.interim('open the work tree and merge it')).toBe('open the worktree and merge it')
    // Edited again, in the part said later.
    text.edited('open the worktree and merge')
    expect(text.final('Open the work tree and merge it now.')).toBe('open the worktree and merge now.')
    expect(text.final('Then stop.')).toBe('open the worktree and merge now. Then stop.')
  })

  it('does not bring back what was removed', () => {
    const text = new LiveText('')
    text.interim('nonsense words')
    text.edited('')
    expect(text.final('Nonsense words.')).toBe('')
    expect(text.interim('good')).toBe('good')
  })

  it('an edit between phrases is where the next one goes on', () => {
    const text = new LiveText('')
    text.final('One.')
    text.edited('One.\n')
    expect(text.interim('two')).toBe('One.\ntwo')
  })
})

it('live dictation rests after a refusal and not after its own limit or a lost link', () => {
  expect(liveOffUntil('dictation.liveQuota', 1000)).toBe(61_000)
  expect(liveOffUntil('dictation.liveFailed', 1000)).toBe(301_000)
  expect(liveOffUntil('dictation.limit', 1000)).toBeNull()
  expect(liveOffUntil('request.noAnswer', 1000)).toBeNull()
})
