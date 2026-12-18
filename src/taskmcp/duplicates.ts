import type { Tracker } from '../tracker/source.js'
import { refusalText } from './fields.js'

/** How long after a repeated create the check looks for a second task with its marker (BTN-2171). */
export const DUPLICATE_CHECK_MS = 60_000
/**
 * How many of the newest tasks the check reads: more than a repeat's own lookup (`MARKER_LIMIT`), as the first task is
 * older by now; 50 is the page every one of the four trackers gives (Forgejo's default cap).
 */
const CHECK_LIMIT = 50

export interface DuplicateDeps {
  /** Runs `call` on the reader's tracker, `write` naming a write (`TasksDeps.run`). */
  run<T>(reader: string, call: (tracker: Tracker) => Promise<T>, write?: string): Promise<T>
  log(line: string): void
  /** Runs `check` after `ms`. */
  later(ms: number, check: () => Promise<void>): void
}

/** A task `tasks_create` created again because a repeat did not find its marker. */
export interface RecreatedTask {
  /** The reader (tracker) it lives in. */
  reader: string
  id: string
  marker: string
  title: string
  retry: string
}

/**
 * A repeated create whose first try may have landed after all (BTN-2171): on GitHub, GitLab, Forgejo and Jira a marker
 * not found does not mean no task has it, so the fact goes to the log at once, and a minute later every task with the
 * marker is read again. A second one is a confirmed duplicate: each of them gets a comment naming the others, as people
 * in the tracker never see the log; nothing is closed, as either may be in work already. A check runs only in memory: a
 * restart in that minute leaves the log line alone. Its failure is only logged, never the call's.
 */
export class Duplicates {
  constructor(private readonly deps: DuplicateDeps) {}

  recreated(task: RecreatedTask): void {
    this.deps.log(`tasks: the create of ${JSON.stringify(task.title)} (retry ${JSON.stringify(task.retry)}) broke off and its marker was not found in ${task.reader}; created ${task.id} again, a second task with the marker may exist`)
    this.deps.later(DUPLICATE_CHECK_MS, () => this.check(task))
  }

  private async check(task: RecreatedTask): Promise<void> {
    try {
      const others = await this.deps.run(task.reader, async (tracker) => {
        const markers = tracker.editor?.markers
        if (markers?.all === undefined) return []
        const others = (await markers.all(task.reader, task.marker, CHECK_LIMIT)).filter((id) => id !== task.id)
        if (others.length === 0) return others
        const group = [task.id, ...others]
        for (const id of group) await tracker.editor!.comment(id, duplicateComment(group.filter((each) => each !== id)), null)
        return others
      }, 'comment')
      this.deps.log(others.length === 0
        ? `tasks: ${task.id} has no duplicate with the same marker in ${task.reader}`
        : `tasks: ${task.id} has a duplicate with the same marker in ${task.reader}: ${others.join(', ')}; commented on each, closed none`)
    } catch (error) {
      this.deps.log(`tasks: the duplicate check of ${task.id} in ${task.reader} failed: ${refusalText(error)}`)
    }
  }
}

function duplicateComment(others: readonly string[]): string {
  const named = others.join(', ')
  return `${named} ${others.length === 1 ? 'is' : 'are'} likely the same task: its create broke off, Even Keel created it again, and the first create had landed after all. Close the copy nobody works on; Even Keel closes nothing itself.`
}
