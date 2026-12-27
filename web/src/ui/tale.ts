/** The line of the start screen as it is printed: all of it laid out at once, letters turned on as they come. */

/** A sentence goes to the next row whole where it can, so a line is cut between sentences; the mark hangs before them. */
export function splitLine(text: string): { mark: string; sentences: string[] } {
  const mark = /^[>●] /.exec(text)?.[0] ?? ''
  return { mark, sentences: text.slice(mark.length).split(/(?<=[.?!…]["»”]?) (?=\S)/) }
}

/**
 * How the letter at `index` of a line looks with `count` letters typed (-1 — the line has not started), its row ending
 * `bottom` px down and the rows open to `open`.
 */
export function letterAt(index: number, count: number, bottom: number, open: number): 'shown' | 'caret' | 'hidden' {
  if (count < 0 || index > count || bottom > open) return 'hidden'
  return index < count ? 'shown' : 'caret'
}

/**
 * The bottom of the lowest row the typing has come to: of the last letter typed or of the one the caret stands on.
 * `bottoms` — per line, per letter; `counts` — as for `letterAt`. `null` — no line has started.
 */
export function rowNeeded(bottoms: readonly (readonly number[])[], counts: readonly number[]): number | null {
  const reached = bottoms.flatMap((line, index) => {
    const count = counts[index] ?? -1
    return count < 0 || line.length === 0 ? [] : [line[Math.min(count, line.length - 1)]!]
  })
  return reached.length === 0 ? null : Math.max(...reached)
}
