/**
 * A copy of each chat draft's text in `localStorage`, read at once: the draft itself is in IndexedDB, which answers only
 * after the first frame, and the field would open empty and then jump to its text (BTN-2128). The draft in IndexedDB is
 * the one that counts; the copy only fills the frames before it is read.
 */
const PREFIX = 'even-keel.chatDraftText.'

/** `key` is the draft's `draftKey`; its separator does not go into a storage key. */
const nameOf = (key: string) => PREFIX + key.replace('\u0000', '.')

function browserStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function draftTextOf(key: string, store: Storage | null = browserStore()): string {
  try {
    return store?.getItem(nameOf(key)) ?? ''
  } catch {
    return ''
  }
}

export function keepDraftText(key: string, text: string, store: Storage | null = browserStore()): void {
  try {
    // Removed first: a text that does not fit leaves no older copy behind.
    store?.removeItem(nameOf(key))
    if (text !== '') store?.setItem(nameOf(key), text)
  } catch {
    // Without a copy the field opens empty until the draft is read.
  }
}

/** Drops the copies of drafts that are gone and adds those of drafts saved before there were copies. */
export function matchDraftTexts(drafts: { key: string; text: string }[], store: Storage | null = browserStore()): void {
  if (store === null) return
  try {
    const saved = new Set(drafts.map((draft) => nameOf(draft.key)))
    const names = Array.from({ length: store.length }, (_, index) => store.key(index))
    for (const name of names) if (name?.startsWith(PREFIX) && !saved.has(name)) store.removeItem(name)
    for (const draft of drafts) if (draftTextOf(draft.key, store) === '') keepDraftText(draft.key, draft.text, store)
  } catch {
    // The same as a copy that cannot be kept.
  }
}
