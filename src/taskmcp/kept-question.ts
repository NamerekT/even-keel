import type { Language } from '../language.js'
import { refusedComment, type AskQuestion } from '../sessions/ask.js'
import type { Tracker } from '../tracker/source.js'
import { NOT_KEPT, type KeptQuestion } from './ask-user.js'
import { refusalText } from './fields.js'

export interface KeptQuestionsDeps {
  /** Runs a write named `write` on the tracker of the task. */
  run<T>(reader: string, call: (tracker: Tracker) => Promise<T>, write: string): Promise<T>
  /** The tracker's own spelling of its question label; `null` — it has none. */
  labelOf(tracker: Tracker, reader: string): Promise<string | null>
  log(line: string): void
}

/**
 * The questions unattended mode refused, put on their tasks by the server (BTN-2408): a model reads the steps that park
 * the task and often does not follow them, and the question would be only in its session. A comment and the question
 * label, never the status: the session may still finish the task, and statuses are not the dispatcher's (invariant 2).
 */
export class KeptQuestions {
  /** The questions already commented, by task: a repeated call adds no second comment. In memory: a restart may add one. */
  private readonly commented = new Map<string, Set<string>>()

  constructor(private readonly deps: KeptQuestionsDeps) {}

  /** `model` — `<Provider> | <model>` of the session. A write that fails is a log line, and the refusal does not claim it. */
  async keep(reader: string, task: string, questions: readonly AskQuestion[], language: Language, model: string | null): Promise<KeptQuestion> {
    const commented = this.commented.get(task) ?? new Set<string>()
    this.commented.set(task, commented)
    const fresh = questions.filter((each) => !commented.has(each.question))
    if (fresh.length > 0) {
      // Before the write: a call repeated meanwhile must not comment the same.
      for (const each of fresh) commented.add(each.question)
      try {
        await this.deps.run(reader, async (tracker) => tracker.editor!.comment(task, refusedComment(fresh, language), model), 'comment')
      } catch (error) {
        for (const each of fresh) commented.delete(each.question)
        this.deps.log(`tasks: ${task}: the question refused in unattended mode was not commented: ${refusalText(error)}`)
        return NOT_KEPT
      }
    }
    return { comment: true, label: await this.label(reader, task) }
  }

  private async label(reader: string, task: string): Promise<string | null> {
    try {
      return await this.deps.run(reader, async (tracker) => {
        const label = await this.deps.labelOf(tracker, reader)
        if (label !== null) await tracker.editor!.relabel(task, { add: [label], remove: [] })
        return label
      }, 'update')
    } catch (error) {
      this.deps.log(`tasks: ${task}: the question label was not put on: ${refusalText(error)}`)
      return null
    }
  }
}
