import { useSyncExternalStore } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { PackagesView } from '../../../src/state.js'

/** Even Keel's own plugin that gives the sessions a browser (`docs/browser.md`). */
const BROWSER_PLUGIN = 'browser'

/** What the line over an HTML in the isolated frame says of the session's browser (BTN-2224). */
export type FileHint =
  /** The package is off in the project: one press on `name` turns it on. */
  | { is: 'offer'; name: string }
  /** The package is on and the machine has no browser that starts; no `cause` — nobody has asked the machine for it yet. */
  | { is: 'why'; cause?: Notice }

/**
 * The line for a file whose tab the session's machine refused with `refusal`. `null` — a browser would not help: the file
 * lies outside the session's folder, the machine is away, this Even Keel has no such package.
 */
export function fileHint(view: PackagesView | undefined, project: string | undefined, refusal: Notice | null): FileHint | null {
  if (view === undefined || project === undefined || refusal?.code !== 'browser.noEngine') return null
  const name = `${BROWSER_PLUGIN}@${view.marketplace?.name}`
  const cell = view.projects[project]?.cells[name]
  if (cell === undefined || view.packages.find((each) => each.name === name)?.removed !== false) return null
  if (!cell.enabled) return { is: 'offer', name }
  return { is: 'why', ...(refusal.cause !== undefined && { cause: refusal.cause }) }
}

/** What a closed line is remembered by: a closed offer does not silence a failure after the package was turned on, nor one failure another. */
export const hintMark = (project: string, hint: FileHint): string => `${project} ${hint.is === 'offer' ? 'offer' : (hint.cause?.code ?? 'browser.installing')}`

const KEY = 'even-keel.chat.fileHints'
const listeners = new Set<() => void>()
let closed: readonly string[] = read()

function read(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((each): each is string => typeof each === 'string') : []
  } catch {
    return []
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The lines closed in this browser. */
export const useClosedHints = (): readonly string[] => useSyncExternalStore(subscribe, () => closed)

export function closeHint(mark: string): void {
  if (closed.includes(mark)) return
  closed = [...closed, mark]
  try {
    localStorage.setItem(KEY, JSON.stringify(closed))
  } catch {}
  for (const listener of listeners) listener()
}
