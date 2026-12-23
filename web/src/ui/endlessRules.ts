import { withoutComments } from './cssRules.js'

export interface EndlessSpot {
  line: number
  text: string
}

/** The endless animations of a stylesheet without `var(--endless)`: they would run on under a modal window (`windowStack.ts`). */
export function endlessSpots(css: string): EndlessSpot[] {
  const text = withoutComments(css)
  return [...text.matchAll(/(?<![\w-])animation(?:-iteration-count)?\s*:([^;{}]*)/g)]
    .filter((found) => animations(found[1]!).some((each) => /\binfinite\b/.test(each) && !each.includes('var(--endless)')))
    .map((found) => ({ line: text.slice(0, found.index).split('\n').length, text: found[0].replace(/\s+/g, ' ').trim() }))
}

/** The animations of a list: split at the commas outside parentheses. */
function animations(value: string): string[] {
  const parts = ['']
  let depth = 0
  for (const char of value) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (char === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += char
  }
  return parts
}
