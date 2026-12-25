import { describe, expect, it } from 'vitest'
import { placeAt } from './dictation.js'
import { liveOffUntil, LiveText, type Span } from './liveText.js'

/** A dictation begun in the field with `|` at its caret, or `[…]` around the selection. */
function at(field: string): LiveText {
  const [start, end] = field.includes('|') ? [field.indexOf('|'), field.indexOf('|')] : [field.indexOf('['), field.indexOf(']') - 1]
  return new LiveText(placeAt(field.replace(/[|[\]]/g, ''), start, end))
}

describe('LiveText', () => {
  it('replaces the open phrase each time and keeps the ready ones', () => {
    const text = at('Fix this:|')
    expect(text.interim('open')).toBe('Fix this: open')
    expect(text.interim('Open the work')).toBe('Fix this: Open the work')
    expect(text.final('Open the worktree.')).toBe('Fix this: Open the worktree.')
    expect(text.interim('and merge')).toBe('Fix this: Open the worktree. and merge')
  })

  it('keeps an edit before the open phrase and goes on with the phrase', () => {
    const text = at('|')
    text.final('One.')
    text.interim('two')
    text.edited('Number one. two')
    expect(text.interim('two three')).toBe('Number one. two three')
  })

  it('after an edit inside the open phrase writes only what is said later, not the phrase again', () => {
    const text = at('|')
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
    const text = at('|')
    text.interim('nonsense words')
    text.edited('')
    expect(text.final('Nonsense words.')).toBe('')
    expect(text.interim('good')).toBe('good')
  })

  it('an edit between phrases is where the next one goes on', () => {
    const text = at('|')
    text.final('One.')
    text.edited('One.\n')
    expect(text.interim('two')).toBe('One.\ntwo')
  })

  it('replaces the open phrase inside the text and puts the next phrases after it', () => {
    const text = at('Start.| End.')
    expect(text.interim('open')).toBe('Start. open End.')
    expect(text.interim('Open the work')).toBe('Start. Open the work End.')
    expect(text.final('Open the worktree.')).toBe('Start. Open the worktree. End.')
    expect(text.interim('and')).toBe('Start. Open the worktree. and End.')
    expect(text.final('And merge.')).toBe('Start. Open the worktree. And merge. End.')
  })

  it('writes one space on each side, whatever number of phrases comes', () => {
    const text = at('work|tree')
    text.interim('one')
    expect(text.final('One.')).toBe('work One. tree')
    expect(text.final('Two.')).toBe('work One. Two. tree')
  })

  it('writes a phrase that begins with punctuation right behind the last one, the open one too', () => {
    const text = at('|')
    text.final('Auf German')
    expect(text.interim('.')).toBe('Auf German.')
    expect(text.interim('. In')).toBe('Auf German. In')
    expect(text.final('. In German.')).toBe('Auf German. In German.')
    expect(text.final('.env')).toBe('Auf German. In German. .env')
  })

  it('writes over the selection once, and gives it back when nothing was said after all', () => {
    const text = at('Open [the old] file')
    expect(text.interim('')).toBe('Open the old file')
    expect(text.interim('a')).toBe('Open a file')
    expect(text.final('')).toBe('Open the old file')
    expect(text.final('A new')).toBe('Open A new file')
    expect(text.final('big')).toBe('Open A new big file')
  })

  it('keeps an edit after the open phrase and goes on with the phrase', () => {
    const text = at('Start.| End.')
    text.interim('two')
    text.edited('Start. two The end.', 14)
    expect(text.interim('two three')).toBe('Start. two three The end.')
    text.edited('Start. two three The end. PS', 28)
    expect(text.final('Two three.')).toBe('Start. Two three. The end. PS')
  })

  it('keeps an edit before the open phrase inside the text', () => {
    const text = at('Start.| End.')
    text.interim('two')
    text.edited('The start. two End.', 9)
    expect(text.interim('two three')).toBe('The start. two three End.')
  })

  it('after an edit inside the open phrase goes on behind what is left of it, not behind the whole text', () => {
    const text = at('Start.| End.')
    text.interim('open the work tree')
    text.edited('Start. open the worktree End.', 20)
    expect(text.interim('open the work tree and merge')).toBe('Start. open the worktree and merge End.')
  })

  it('what is typed right behind the words stays theirs, and the next ones go behind it', () => {
    const text = at('Start.| End.')
    text.interim('two')
    text.edited('Start. two, End.', 11)
    expect(text.interim('two three')).toBe('Start. two, three End.')
  })

  it('tells by the caret where a letter was typed that stands on both sides', () => {
    const before = at('a|')
    before.final('b')
    before.edited('a bb', 4)
    expect(before.interim('c')).toBe('a bb c')
    const after = at('x|\n\n')
    after.edited('x\n\n\n', 4)
    expect(after.interim('c')).toBe('x c\n\n\n')
  })

  it('an edit away from the selection leaves it to be written over, one in it does not', () => {
    const away = at('Open [the old] file')
    away.edited('Open the old file now', 21)
    expect(away.interim('a new')).toBe('Open a new file now')
    const inside = at('Open [the old] file')
    inside.edited('Open it file', 7)
    expect(inside.interim('now')).toBe('Open it now file')
  })

  it('goes on when the whole field was emptied', () => {
    const text = at('Start.| End.')
    text.interim('two')
    text.edited('', 0)
    expect(text.interim('two three')).toBe('three')
  })
})

describe("the caret while words are written", () => {
  /** What the write makes of the person's caret or selection, in the text it left. */
  function kept(text: LiveText, write: () => string, span: Span): string {
    const move = text.mover()
    const value = write()
    const [start, end] = move(span)
    return `${value.slice(0, start)}[${value.slice(start, end)}]${value.slice(end)}`
  }

  it('goes with the words when it stood behind them', () => {
    const text = at('Start.| End.')
    expect(kept(text, () => text.interim('two'), [6, 6])).toBe('Start. two[] End.')
    expect(kept(text, () => text.final('Two three.'), [10, 10])).toBe('Start. Two three.[] End.')
  })

  it('leaves the selection for the end of the words written over it', () => {
    const text = at('Open [the old] file')
    expect(kept(text, () => text.interim('a new'), [5, 12])).toBe('Open a new[] file')
  })

  it('stays at its letter when the person put it elsewhere', () => {
    const text = at('Start.| End.')
    text.interim('two')
    expect(kept(text, () => text.interim('two three'), [2, 2])).toBe('St[]art. two three End.')
    expect(kept(text, () => text.interim('two three four'), [18, 20])).toBe('Start. two three four E[nd].')
  })

  it('stays before the text after a gap that was not there', () => {
    const text = at('work|tree')
    expect(kept(text, () => text.interim('and'), [6, 6])).toBe('work and tr[]ee')
  })
})

it('live dictation rests after a refusal and not after its own limit or a lost link', () => {
  expect(liveOffUntil('dictation.liveQuota', 1000)).toBe(61_000)
  expect(liveOffUntil('dictation.liveFailed', 1000)).toBe(301_000)
  expect(liveOffUntil('dictation.limit', 1000)).toBeNull()
  expect(liveOffUntil('request.noAnswer', 1000)).toBeNull()
})
