/** The part of a card a write changes: only that part's controls wait for the answer. */
export const writeKey = (name: string, body: Record<string, unknown>): string => (name === 'builtin/edit' ? String(body.field) : name)

export type Writes = Readonly<Record<string, number>>

/** Writes of one key may overlap, so they are counted. */
export function counted(writes: Writes, key: string, by: 1 | -1): Writes {
  const { [key]: now = 0, ...rest } = writes
  return now + by > 0 ? { ...rest, [key]: now + by } : rest
}
