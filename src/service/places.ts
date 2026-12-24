import type { Places } from '../access/needs.js'
import { handoffsOf } from '../chain/launches.js'
import type { LaunchEntry } from '../chain/model.js'
import { isChatName } from '../chats/model.js'
import { idPrefixOf, ownerOf, type Readers } from '../config.js'
import { parseTaskId } from '../tracker/model.js'

export interface PlacesDeps {
  readers: () => Readers
  configuredProject: (task: string) => string | undefined
  /** The key now of a task that had this one before it moved. */
  nowOf: (task: string) => Promise<string | null>
  launches: () => LaunchEntry[]
  /** The name the session monitor found the session under. */
  nameOf: (sessionId: string) => string | undefined
  chats: { projectOf(sessionId: string, named?: string): string | undefined; projectOfChat(id: string): Promise<string | undefined> }
  secrets: () => { id: string; project: string }[]
  consents: () => { id: string; project: string }[]
}

const only = (project: string | undefined): string[] => (project === undefined ? [] : [project])

/** The project of a session: its task's by the launch log, else its chat's. */
export function projectOfSession(deps: Pick<PlacesDeps, 'launches' | 'nameOf' | 'chats'>, sessionId: string): string | undefined {
  const run = handoffsOf(deps.launches(), sessionId)
  if (run !== undefined) return run.project
  const named = deps.nameOf(sessionId)
  return deps.chats.projectOf(sessionId, isChatName(named) ? named : undefined)
}

/** Which project a request of the page is about (BTN-2299, `docs/web/rights.md`). */
export function placesOf(deps: PlacesDeps): Places {
  // Two projects may have one key (BTN-271), and the built-in tracker then looks for the task in each: every one counts.
  const projectsOf = (task: string): string[] => {
    const readers = deps.readers()
    const prefix = parseTaskId(task)?.project
    const byKey = Object.keys(readers.projects).filter((reader) => idPrefixOf(readers, reader) === prefix)
    return [...new Set([...only(deps.configuredProject(task)), ...byKey.map((reader) => ownerOf(readers, reader))])]
  }
  return {
    task: async (key) => {
      const found = projectsOf(key)
      if (found.length > 0) return found
      const now = await deps.nowOf(key)
      return now === null ? [] : projectsOf(now)
    },
    session: async (id) => only(projectOfSession(deps, id)),
    chat: async (id) => only(await deps.chats.projectOfChat(id)),
    secret: async (id) => only(deps.secrets().find((card) => card.id === id)?.project),
    consent: async (id) => only(deps.consents().find((card) => card.id === id)?.project),
  }
}
