import type { Notice } from '../../../src/notice/notice.js'
import { withoutShots, type ReplyBlock } from './replyBlocks.js'

/**
 * A copy of each chat draft in `localStorage`, all of it but the files' bytes: written at once on every change, where
 * IndexedDB may not finish a write before a reload or may fail (EKR-231). `at` tells which of the two is newer. A copy
 * with nothing in it says the draft was sent or erased, until IndexedDB has forgotten it too.
 */
export interface DraftCopy {
  /** `draftKey` of the draft. */
  key: string
  task: string
  text: string
  /** The replies gathered over the field, absent without any; the pictures of the places are only in IndexedDB. */
  blocks?: ReplyBlock[]
  /** The names of the draft's files, in order; the files themselves are only in IndexedDB. */
  files: string[]
  failure?: Notice
  /** `MailRecovery.restored`: the returned letters whose text is already in the draft. */
  restored?: string[]
  /** Epoch ms of the last change, the draft's `savedAt`. */
  at: number
}

type CopyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

const PREFIX = 'even-keel.chatDraftText.'

/** The separator of `draftKey` does not go into a storage key. */
const nameOf = (key: string) => PREFIX + key.replace('\u0000', '.')

function browserStore(): CopyStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function copyAt(name: string, store: CopyStore | null): DraftCopy | null {
  try {
    const copy = JSON.parse(store?.getItem(name) ?? 'null') as Partial<DraftCopy> | null
    const whole = typeof copy?.key === 'string' && typeof copy.task === 'string' && typeof copy.text === 'string' && typeof copy.at === 'number' && Array.isArray(copy.files)
    return whole ? (copy as DraftCopy) : null
  } catch {
    return null
  }
}

export function draftCopyOf(key: string, store: CopyStore | null = browserStore()): DraftCopy | null {
  return copyAt(nameOf(key), store)
}

export function keepDraftCopy(copy: DraftCopy, store: CopyStore | null = browserStore()): void {
  try {
    store?.setItem(nameOf(copy.key), JSON.stringify({ ...copy, blocks: copy.blocks && withoutShots(copy.blocks) }))
  } catch {
    // A text that does not fit leaves the older copy, which is better than none; a sent one must not come back.
    if (copy.text === '' && !copy.blocks?.length) removeCopy(copy.key, store)
  }
}

/** Drops the copy unless the draft has changed since `at`. */
export function dropDraftCopy(key: string, at: number, store: CopyStore | null = browserStore()): void {
  if (draftCopyOf(key, store)?.at === at) removeCopy(key, store)
}

function removeCopy(key: string, store: CopyStore | null): void {
  try {
    store?.removeItem(nameOf(key))
  } catch {
    // Nothing to drop it from.
  }
}

export function draftCopies(store: CopyStore | null = browserStore()): DraftCopy[] {
  try {
    const names = Array.from({ length: store?.length ?? 0 }, (_, index) => store?.key(index) ?? '')
    return names.filter((name) => name.startsWith(PREFIX)).flatMap((name) => copyAt(name, store) ?? [])
  } catch {
    return []
  }
}
