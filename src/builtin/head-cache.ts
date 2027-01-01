import type { BuiltinStore, BuiltinTaskHead, TaskKey } from './store.js'

const keyOf = ({ project, number }: TaskKey) => `${project}\n${number}`

/**
 * The tasks read by their keys, kept until the database's change mark moves (BTN-2808): the status poll asks for the
 * same ones every 5 s. Gives a lookup over what is read; a key of no task is kept as such.
 */
export function headCache(store: Pick<BuiltinStore, 'changeMark' | 'heads'>) {
  let kept = { mark: '', heads: new Map<string, BuiltinTaskHead | undefined>() }
  return async (keys: readonly TaskKey[]): Promise<(key: TaskKey) => BuiltinTaskHead | undefined> => {
    // The mark is read before the tasks: a write between the two is read again at the next call.
    const mark = await store.changeMark()
    if (mark !== kept.mark) kept = { mark, heads: new Map() }
    // Held for the whole call: a call that finds a newer mark meanwhile starts another map, never filled from here.
    const { heads } = kept
    const unread = keys.filter((key) => !heads.has(keyOf(key)))
    if (unread.length > 0) {
      const found = new Map((await store.heads(unread)).map((head) => [keyOf(head), head]))
      for (const key of unread) heads.set(keyOf(key), found.get(keyOf(key)))
    }
    return (key) => heads.get(keyOf(key))
  }
}
