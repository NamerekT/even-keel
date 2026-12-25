import { dictated, type Dictated, type Place } from './dictation.js'

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')

/** A caret or a selection in the field: its start and end. */
export type Span = [number, number]

/**
 * The field's text while a dictation goes on (BTN-1532, BTN-2371): what stands before the words, the open phrase, which
 * comes whole and corrected each time, and what stands after them. A person may edit the field meanwhile: nothing they
 * wrote is overwritten, and nothing they saw or removed is written again — of a phrase edited inside, only the words
 * said after the edit go on, right behind what is left of it.
 */
export class LiveText {
  private open = ''
  /** The words of the open phrase the person's edit has made theirs. */
  private taken = 0
  /** The field as it is now. */
  private shown: Dictated

  constructor(private place: Place) {
    this.shown = dictated(place, '')
  }

  get text(): string {
    return this.shown.before + this.shown.words + this.shown.after
  }

  /** The words' end: where the caret that goes with them stands. */
  get end(): number {
    return this.shown.before.length + this.shown.words.length
  }

  /** The open phrase as it is heard now; the field's text. */
  interim(text: string): string {
    this.open = this.rest(text)
    this.shown = dictated(this.place, this.open)
    return this.text
  }

  /** The open phrase is ready: the next one begins. The field's text. */
  final(text: string): string {
    const value = this.interim(text)
    if (this.open !== '') this.place = { before: value.slice(0, this.end), selected: '', after: this.shown.after }
    this.open = ''
    this.taken = 0
    this.shown = dictated(this.place, '')
    return value
  }

  /** The field is not what was written last: the person changed it. Their caret tells apart two edits of the same outcome. */
  edited(value: string, caret?: number): void {
    const { before, words, after } = this.shown
    const { from, tail } = changeOf(this.text, value, caret)
    const kept = words.length + after.length
    if (tail >= kept) {
      this.shown = { before: value.slice(0, value.length - kept), words, after }
    } else if (from > this.end) {
      this.shown = { before, words, after: value.slice(this.end) }
    } else {
      this.taken += wordsOf(this.open).length
      this.open = ''
      const at = value.length - Math.min(tail, after.length)
      this.shown = { before: value.slice(0, at), words: '', after: value.slice(at) }
    }
    this.place = { before: this.shown.before, selected: this.open === '' ? this.shown.words : '', after: this.shown.after }
  }

  /**
   * Taken before a write: where the person's caret goes with it. One behind the words, or the selection they are written
   * over, goes on with them; any other stays at its letters.
   */
  mover(): (span: Span) => Span {
    const { end, text } = this
    const start = this.open === '' ? end - this.shown.words.length : end
    return ([from, to]) => {
      if (to === end && (from === end || from === start)) return [this.end, this.end]
      const moved = this.text.length - text.length
      return [from >= end ? from + moved : Math.min(from, this.end), to > end ? to + moved : Math.min(to, this.end)]
    }
  }

  private rest(text: string): string {
    return this.taken === 0 ? text.trim() : wordsOf(text).slice(this.taken).join(' ')
  }
}

/** The one changed piece between two texts: where it begins, and how many letters after it are the same. */
function changeOf(old: string, now: string, caret?: number): { from: number; tail: number } {
  const shorter = Math.min(old.length, now.length)
  let head = 0
  while (head < shorter && old[head] === now[head]) head += 1
  let tail = 0
  while (tail < shorter && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1
  const same = Math.min(head + tail, shorter)
  // Of a letter typed beside its like either may be the new one: it is the one before the caret.
  if (caret !== undefined) tail = Math.min(tail, Math.max(same - head, now.length - caret))
  return { from: same - tail, tail }
}

const QUOTA_PAUSE_MS = 60_000
const FAILURE_PAUSE_MS = 5 * 60_000

/** Until when the microphone works another way after live dictation ended with this code; `null` — the next press is live again. */
export function liveOffUntil(code: string, now: number): number | null {
  if (code === 'dictation.limit' || code === 'request.noAnswer') return null
  return now + (code === 'dictation.liveQuota' || code === 'dictation.ownQuota' ? QUOTA_PAUSE_MS : FAILURE_PAUSE_MS)
}
