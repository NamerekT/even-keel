/** The row the keyboard or the pointer picked: by its id, so that a tracker's late rows above it do not move the pick. */
export interface Pick {
  /** What was asked when it was picked: the query, the tab and the scope. Another question starts at the first row. */
  asked: string | null
  id: string | null
  at: number
}

type Row = { readonly id: string }

/** Nothing picked yet: the first row, whichever it is. */
export const FIRST: Pick = { asked: null, id: null, at: 0 }

/** Where the pick stands among the rows of now: at its row, or at its old place once that row is gone. */
export function pickedIndex(rows: readonly Row[], pick: Pick, asked: string): number {
  if (pick.asked !== asked) return 0
  const now = rows.findIndex((row) => row.id === pick.id)
  return now >= 0 ? now : Math.max(0, Math.min(pick.at, rows.length - 1))
}

/** The pick `by` rows from `from`, inside the rows there are. */
export function stepped(rows: readonly Row[], from: number, by: number, asked: string): Pick {
  const at = Math.max(0, Math.min(from + by, rows.length - 1))
  return { asked, id: rows[at]?.id ?? null, at }
}
