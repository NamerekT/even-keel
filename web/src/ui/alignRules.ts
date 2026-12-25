import { withoutComments } from './cssRules.js'

/** A `vertical-align` that misses the middle of the capitals (docs/design/blocks.md, "Beside text"). */
export interface AlignSpot {
  line: number
  text: string
}

const DECLARATION = /(?<=[{;\s])vertical-align\s*:\s*([^;}]+)/gi
const SHIFT = /\d(?:px|em)\b/i
const CAPITALS = /\dcap\b/i

/** `middle` is the middle of the small letters, a shift in px or em fits one font; a shift counted from `cap` holds in any. */
export function alignSpots(css: string): AlignSpot[] {
  const text = withoutComments(css)
  return [...text.matchAll(DECLARATION)]
    .filter(([, value = '']) => /^middle\b/i.test(value) || (SHIFT.test(value) && !CAPITALS.test(value)))
    .map((found) => ({
      line: text.slice(0, found.index).split('\n').length,
      text: found[0].trim().replace(/\s+/g, ' ').toLowerCase(),
    }))
}

/** The count per file, files without a spot left out, keys sorted: the shape of the baseline file. */
export function alignCounts(sheets: Record<string, string>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const file of Object.keys(sheets).sort()) {
    const count = alignSpots(sheets[file] ?? '').length
    if (count > 0) counts[file] = count
  }
  return counts
}
