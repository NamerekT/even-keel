import { isChatName } from '../chats/model.js'
import type { StartedPackages } from '../packages/started.js'
import type { Caller } from './host.js'

/** A page file of a session's folder that stands in no tab of the session. */
export interface UnshownPage {
  /** Real: no link is left in it. */
  path: string
  /** From the session's folder, with forward slashes, as `tab_open` takes it. */
  file: string
}

/**
 * Of the `files` a session's message names, those it could open and does not show, for the `browser` package's `Stop`
 * hook (BTN-2574, `docs/browser/files.md`). Answered on the session's machine, where its folder and its tabs are.
 */
export type UnshownPages = (sessionId: string, files: readonly string[]) => Promise<UnshownPage[]>

/** A message names no more; the hook has a limit of its own. */
const FILES_MAX = 50

/**
 * The answer of a machine's sessions. Only a project chat's: nobody reads a chain session's answer the moment it comes,
 * and its folder goes after Done. And only while the chat's set has the package: the hooks of a plugin turned off in a
 * live session stay loaded until its process ends, though `tab_open` is gone at once (BTN-2577).
 */
export function unshownOfChats(
  started: Pick<StartedPackages, 'of' | 'ownOf'>,
  packages: () => { pluginFolders(project: string, task: null, own?: Record<string, boolean>): readonly { plugin: string }[] },
  unshown: (caller: Caller, files: readonly string[]) => Promise<UnshownPage[]>,
): UnshownPages {
  return async (sessionId, files) => {
    const session = started.of(sessionId)
    if (session === undefined || !isChatName(session.task)) return []
    const set = packages().pluginFolders(session.project, null, started.ownOf(session.task))
    if (!set.some(({ plugin }) => plugin === 'browser')) return []
    return unshown({ project: session.project, chat: session.task }, files)
  }
}

/** The files a hook's request asks about; `undefined` — it is no such request. */
export function namedFilesOf(body: unknown): string[] | undefined {
  const files = (body as { files?: unknown } | null)?.files
  return Array.isArray(files) && files.length <= FILES_MAX && files.every((each) => typeof each === 'string') ? files : undefined
}
