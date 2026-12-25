import type { TabInput } from '../../../src/browser/live.js'
import { typedInputs } from '../pages/liveInput.js'

/** What a field's change took the place of, and what it put there. `caret` — where the field's caret stands after it. */
export function changeOf(before: string, now: string, caret: number): { start: number; end: number; text: string } {
  const least = Math.min(before.length, now.length)
  let tail = 0
  while (tail < Math.min(least, now.length - caret) && before[before.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  let start = 0
  while (start < least - tail && before[start] === now[start]) start++
  // Half of a character is no place for a caret.
  if (start > 0 && /[\uD800-\uDBFF]/.test(now[start - 1] ?? before[start - 1]!)) start--
  if (tail > 0 && /[\uDC00-\uDFFF]/.test(now[now.length - tail]!)) tail--
  return { start, end: before.length - tail, text: now.slice(start, now.length - tail) }
}

/** A field typed into right in the mirror, as the page is to get it. `caret: null` — a field that tells of none. */
export function fieldInputs(id: number, before: string, now: string, caret: number | null): TabInput[] {
  if (before === now) return []
  if (caret === null) return typedInputs(before, now)
  const { start, end, text } = changeOf(before, now, caret)
  return [{ kind: 'caret', id, start, end }, ...(text === '' ? typedInputs('x', '') : typedInputs('', text))]
}
