import { fail, notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { TaskCard, TaskComment } from '../../../src/tracker/card.js'
import { fakeReady } from './fakeCards.js'

/**
 * `?asking=backlog|failed|kept` (BTN-2431): ABC-19 stands in the backlog with the question its session left there.
 * `failed` — no answer is ever written; `kept` — the first try writes the comment and takes the label off, but the task
 * stays in the backlog until the second one.
 */
const ASKING = 'ABC-19'

const QUESTION = `Which column holds the key of a task?

1. The first one, whatever its name (recommended)
2. The one named "Key"
3. Ask on every import`

const answers = new Map<string, TaskComment[]>()
const askedAt = Date.now() - 2 * 3_600_000

export function withAskingTask(state: EvenKeelState): EvenKeelState {
  return { ...state, tasks: state.tasks.map((task) => (task.id === ASKING ? { ...task, question: true } : task)) }
}

/** The card with the question and with what was answered while the page lives. */
export function withFakeAnswers(card: TaskCard | null, mode: string | null): TaskCard | null {
  if (card === null || mode === null || card.id !== ASKING) return card
  const journal = (id: string, by: 'agent' | 'person') => (card.edit === null ? {} : { journal: { id, by, model: by === 'agent' ? 'Claude | opus' : null } })
  const asked: TaskComment = { author: 'Claude | opus', at: askedAt, text: QUESTION, ...journal('asked', 'agent') }
  const given = (answers.get(card.id) ?? []).map((each, index) => ({ ...each, ...journal(`answer-${index}`, 'person') }))
  return { ...card, comments: [...card.comments.filter((each) => each.at < askedAt), asked, ...given] }
}

/** What the answer left behind; a refusal is thrown by `then` once this state is on the page. */
export function fakeTaskAnswer(state: EvenKeelState, body: Record<string, unknown>, mode: string | null): { state: EvenKeelState; then: () => void } {
  const task = String(body.task)
  if (mode === 'failed') throw fail('task.answerFailed', { task }, { cause: notice('builtin.exporting', {}) })
  const again = answers.has(task)
  if (!again) answers.set(task, [{ author: 'John Doe', at: Date.now(), text: String(body.text) }])
  const answered = { ...state, tasks: state.tasks.map((each) => (each.id === task ? { ...each, question: false } : each)) }
  if (mode === 'kept' && !again) {
    return {
      state: answered,
      then: () => {
        throw fail('task.answerKept', { task }, { cause: notice('builtin.exporting', {}) })
      },
    }
  }
  return { state: fakeReady(answered, task), then: () => {} }
}
