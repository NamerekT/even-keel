/** A field as a settings form holds it: text, a switch, or the picks of a list. */
export type Value = string | boolean | readonly string[]
export type Values = Readonly<Record<string, Value>>

/** A form's draft: what each field started from, and what is in it now. */
export interface Draft {
  base: Values
  edit: Values
  adding?: Readonly<Record<string, PendingRow>>
}

export interface PendingRow {
  cells: readonly string[]
  checked?: boolean
  /** The whole field with the new row appended, in the field's draft format. */
  value: string
  valid: boolean
}

export function pendingRow(draft: Draft, key: string, row: PendingRow | null): Draft {
  const adding = { ...draft.adding }
  if (row === null) delete adding[key]
  else adding[key] = row
  const { adding: _before, ...rest } = draft
  return Object.keys(adding).length === 0 ? rest : { ...rest, adding }
}

/** Whether two values of a field come to the same thing, as the service would store them. */
export type Same = (key: string, a: Value, b: Value) => boolean

/**
 * The draft against the file as it is now. Where the file still holds what a field started from, the field stays as it is.
 * Where the file changed, a field nobody edited takes the new value, a field edited into that value starts from it,
 * and an edited one keeps its edit and its base: the file then differs from the base, which `conflicts` shows.
 */
export function rebase(draft: Draft | undefined, saved: Values, same: Same): Draft {
  if (draft === undefined) return { base: saved, edit: saved }
  const base: Record<string, Value> = {}
  const edit: Record<string, Value> = {}
  let next = draft
  for (const [key, now] of Object.entries(saved)) {
    const started = draft.base[key]
    const typed = draft.edit[key]
    const pending = draft.adding?.[key]
    if (pending !== undefined && !(pending.valid && same(key, pending.value, now))) {
      base[key] = started ?? now
      edit[key] = typed ?? now
    } else if (pending !== undefined) {
      base[key] = edit[key] = now
      next = pendingRow(next, key, null)
    } else if (started === undefined || typed === undefined) {
      base[key] = edit[key] = now
    } else if (same(key, started, now)) {
      base[key] = started
      edit[key] = typed
    } else if (same(key, typed, started)) {
      base[key] = edit[key] = now
    } else {
      base[key] = same(key, typed, now) ? now : started
      edit[key] = typed
    }
  }
  return { ...next, base, edit }
}

/**
 * The draft to keep once the file changed under it, or `undefined` while the kept one still holds.
 * Keeping each step matters: a field saved and then changed back by the service (a CLI dialog's "Use installed", BTN-598)
 * must start from the saved value, not from the one before the save, or the form shows the old edit again.
 */
export function settled(stored: Draft | undefined, saved: Values, same: Same): Draft | undefined {
  if (stored === undefined) return undefined
  const next = rebase(stored, saved, same)
  const keys = new Set([...Object.keys(stored.base), ...Object.keys(next.base)])
  const holds = (key: string, a: Value | undefined, b: Value | undefined) => a !== undefined && b !== undefined && same(key, a, b)
  const kept = JSON.stringify(stored.adding) === JSON.stringify(next.adding) && [...keys].every((key) => holds(key, stored.base[key], next.base[key]) && holds(key, stored.edit[key], next.edit[key]))
  return kept ? undefined : next
}

export const edited = (draft: Draft, key: string, value: Value): Draft => ({ ...pendingRow(draft, key, null), edit: { ...draft.edit, [key]: value } })

/**
 * An edit of a field whose '' is "as shared" and whose control shows the value in force. Set back to the value it started
 * with in force, it takes its start again: one that inherited inherits again instead of turning own with an equal value.
 */
export function inheritedEdit(draft: Draft, key: string, value: Value, shared: Value, same: Same): Draft {
  const start = draft.base[key]!
  return edited(draft, key, same(key, value, start === '' ? shared : start) ? start : value)
}

/**
 * An edit of fields kept own by `flag`: the first one turns the flag on with the `shared` values as the start, and
 * edited back to the shared values while the flag started off, the fields inherit again as they started.
 */
export function ownEdited(draft: Draft, flag: string, shared: Values, key: string, value: Value, same: Same): Draft {
  const own = draft.edit[flag] === true ? draft : Object.entries(shared).reduce((each, [field, start]) => edited(each, field, start), edited(draft, flag, true))
  const next = edited(own, key, value)
  const back = draft.base[flag] === false && Object.entries(shared).every(([field, start]) => same(field, next.edit[field]!, start))
  return back ? Object.keys(shared).reduce((each, field) => edited(each, field, draft.base[field]!), edited(next, flag, false)) : next
}

/** The fields among `keys` whose value differs from what they started from. */
export const changed = (draft: Draft, keys: readonly string[], same: Same): string[] => keys.filter((key) => draft.adding?.[key] !== undefined || !same(key, draft.edit[key]!, draft.base[key]!))

/** The changed fields among `keys` that the file changed too since the draft started. */
export const conflicts = (draft: Draft, saved: Values, keys: readonly string[], same: Same): string[] =>
  changed(draft, keys, same).filter((key) => !same(key, saved[key]!, draft.base[key]!))

/** The draft with the fields of `keys` back to what the file holds now. */
export function reverted(draft: Draft, saved: Values, keys: readonly string[]): Draft {
  const back = Object.fromEntries(keys.map((key) => [key, saved[key]!]))
  const cleared = keys.reduce((each, key) => pendingRow(each, key, null), draft)
  return { ...cleared, base: { ...draft.base, ...back }, edit: { ...draft.edit, ...back } }
}

/** What a save of the fields of `keys` sends: the base with only their edits, and the base to judge it against. */
export function sent(draft: Draft, keys: readonly string[]): { form: Values; base: Values } {
  return { form: { ...draft.base, ...Object.fromEntries(keys.map((key) => [key, draft.adding?.[key]?.value ?? draft.edit[key]!])) }, base: draft.base }
}
