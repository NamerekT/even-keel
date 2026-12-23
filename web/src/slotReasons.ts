import type { Notice } from '../../src/notice/notice.js'

/** Why a slot is not free: `slot` — its folder's name, `path` — the whole path, for the copy button. */
export type SlotReason =
  | { kind: 'dirty'; slot: string; path: string; files: string[] }
  | { kind: 'busy'; slot: string; tasks: string[] }

/** The reasons of a `slot.waiting`, one per slot; empty for any other wait, which is said by its text. */
export function slotReasons(notice: Notice): SlotReason[] {
  if (notice.code !== 'slot.waiting') return []
  return (notice.items ?? []).flatMap((item): SlotReason[] => {
    if (item.code === 'slot.dirty') {
      const path = item.params.full ?? item.params.path
      return [{ kind: 'dirty', slot: folderName(path), path, files: uncommittedFiles(item.detail) }]
    }
    if (item.code === 'slot.busy') return [{ kind: 'busy', slot: folderName(item.params.path), tasks: tasksOf(item.params.sessions) }]
    if (item.code === 'slot.busyStart') return [{ kind: 'busy', slot: folderName(item.params.slot), tasks: tasksOf(item.params.sessions) }]
    return []
  })
}

/** The paths of `git status --porcelain`; its first line comes without the leading space, trimmed with the output. */
export function uncommittedFiles(status: string | undefined): string[] {
  return (status ?? '').split('\n').flatMap((line) => {
    const path = /^\s*[A-Z?!]{1,2}\s+(.+)$/.exec(line)?.[1]?.split(' -> ').at(-1)
    return path === undefined ? [] : [path.replace(/^"(.*)"$/, '$1')]
  })
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

/** The sessions come as `ABC-9 (<session id>)`. */
const tasksOf = (sessions: string[]) => [...new Set(sessions.map((each) => each.replace(/ \([^)]*\)$/, '')))]
