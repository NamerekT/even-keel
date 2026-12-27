import { EditRefused } from '../tracker/editor.js'
import { parseTaskId } from '../tracker/model.js'
import type { Args } from './args.js'
import type { SessionFiles } from './files.js'
import type { NoteWriter } from './carried.js'

/** Where a call came from: the project of the server's address and, for a chain session, its task. */
export interface TasksScope {
  /** The project's id; `null` — an address without one (a session started by hand): each call names its project. */
  project: string | null
  task: string | null
  /** The project chat whose session made the call, from the logbook's address (BTN-1890); absent — none named. */
  chat?: string
  /** The session's agent has no question tool of its own, so its address shows `ask_user` (BTN-2138). */
  asks?: true
  /**
   * The session's working folder as the call may use it (BTN-895, BTN-990): a chain session's worktree, otherwise the
   * repository of the project; absent — not known, nothing is attached or downloaded.
   */
  files?: SessionFiles
  /** The task's session that made the call, as the machine's gateway names it (`handoff_write`, BTN-1046). */
  writer?: NoteWriter
  /** The machine whose gateway carried the call to the hub (`HubMcp`); absent — the hub's own gateway. */
  machine?: string
}

/** A tracker of a project the tools serve (BTN-892): the project's own or one of its feeds. */
export interface TaskReader {
  /** What the tracker layer reads it by: the project's GUID or the feed's. */
  id: string
  /** The project it belongs to. */
  project: string
  /** The prefix of its task keys, in upper case. */
  prefix: string
}

/** What tells the tracker a call means. */
export interface AddressDeps {
  /** The project's trackers, its own first, then its feeds. */
  readers(project: string): TaskReader[]
  /** The tracker the tools serve whose task keys carry this prefix, a project's or a feed's; `null` — none. */
  readerOfPrefix(prefix: string): TaskReader | null
  /** The key of the task that had this one in a tracker its project left (`FormerNames`); `null` — none had. */
  nowOf?(key: string): Promise<string | null>
  /**
   * Whether a machine may reach the project's tasks (`HubMcp.inPool`, BTN-1573): asked of each call on `/tasks` without a
   * project that a machine carried; absent — every project.
   */
  inPool?(machine: string, project: string): Promise<boolean>
}

/** The trackers a call reaches, by the project and task keys it names and the address it came by. */
export class TaskAddresses {
  constructor(private readonly deps: AddressDeps) {}

  /**
   * The trackers of the call's project: a chain session's address's; otherwise the project whose key — its own or a
   * feed's — `project` gives, by default the address's (the page's chat, BTN-1747); `named` — the tracker that key gives.
   */
  async projectOf(args: Args, scope: TasksScope): Promise<{ readers: TaskReader[]; named: TaskReader | null }> {
    const chain = scope.project !== null && scope.task !== null
    const key = chain ? undefined : args.text('project')?.trim().toUpperCase() || undefined
    if (scope.project !== null && key === undefined) return { readers: this.deps.readers(scope.project), named: null }
    if (key === undefined) throw new EditRefused('"project" is required: the key of the project, as in its task keys')
    const named = await this.anyReader(key, scope)
    return { readers: this.deps.readers(named.project), named }
  }

  /**
   * The task `key` names and its tracker. A key no tracker of the call gives may be a former name of a task whose project
   * came back to the built-in tracker (BTN-1294): the task goes by its key now.
   */
  async taskOf(key: string, scope: TasksScope): Promise<{ key: string; reader: TaskReader }> {
    try {
      return { key, reader: await this.readerOfTask(key, scope) }
    } catch (error) {
      const now = error instanceof EditRefused ? ((await this.deps.nowOf?.(key)) ?? null) : null
      if (now === null) throw error
      return { key: now, reader: await this.readerOfTask(now, scope) }
    }
  }

  /**
   * The tracker of a task by its key's prefix: a chain session's only among its project's (BTN-1127); otherwise the
   * address's project's first, then any project's.
   */
  private async readerOfTask(key: string, scope: TasksScope): Promise<TaskReader> {
    const parsed = parseTaskId(key)
    if (parsed === null) throw new EditRefused(`"${key}" is not a task key such as ABC-12`)
    const readers = scope.project === null ? [] : this.deps.readers(scope.project)
    const found = readers.find((each) => each.prefix === parsed.project)
    if (found !== undefined) return found
    if (scope.project !== null && scope.task !== null) {
      throw new EditRefused(`${key} is not a task of this project; its trackers give ${readers.map((each) => each.prefix).join(', ')} keys`)
    }
    return this.anyReader(parsed.project, scope)
  }

  /** The tracker of any project the tools serve whose keys carry this prefix, within a machine's pool. */
  private async anyReader(prefix: string, scope: TasksScope): Promise<TaskReader> {
    const found = this.deps.readerOfPrefix(prefix)
    if (found === null) throw new EditRefused(`no project ${prefix} keeps its tasks where these tools reach`)
    await this.checkPool(found, scope)
    return found
  }

  /** A machine's call without the project in its address reaches only the projects of the machine's pool. */
  private async checkPool(reader: TaskReader, scope: TasksScope): Promise<void> {
    if (scope.machine === undefined || this.deps.inPool === undefined) return
    if (await this.deps.inPool(scope.machine, reader.project)) return
    throw new EditRefused(
      `the project of ${reader.prefix} keys is not on this machine: its tasks are reached from the hub or a machine of the project; a person adds this machine in the project's machines ("Connect a machine")`,
    )
  }
}

/** The tracker `tracker` names among the project's; `null` — none named. */
export function trackerArg(args: Args, readers: TaskReader[]): TaskReader | null {
  const prefix = args.text('tracker')?.trim().toUpperCase()
  if (prefix === undefined || prefix === '') return null
  const found = readers.find((each) => each.prefix === prefix)
  if (found === undefined) throw new EditRefused(`the project has no tracker ${prefix}; its trackers are ${readers.map((each) => each.prefix).join(', ')}`)
  return found
}
