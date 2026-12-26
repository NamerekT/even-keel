import { isChatName } from '../chats/model.js'
import type { Started } from '../packages/started.js'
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

/** Only a project chat's session: nobody reads a chain session's answer the moment it comes, and its folder goes after Done. */
export function chatOf(started: Pick<Started, 'project' | 'task'> | undefined): Caller | undefined {
  return started !== undefined && isChatName(started.task) ? { project: started.project, chat: started.task } : undefined
}

/** The files a hook's request asks about; `undefined` — it is no such request. */
export function namedFilesOf(body: unknown): string[] | undefined {
  const files = (body as { files?: unknown } | null)?.files
  return Array.isArray(files) && files.length <= FILES_MAX && files.every((each) => typeof each === 'string') ? files : undefined
}
