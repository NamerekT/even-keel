import type { TaskMoves } from '../machine/tasks.js'
import { laneOf } from './lanes.js'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps, HeldAnswer } from './model.js'
import { PROMPTS } from './prompts.js'

/**
 * The user's answers to skipped tasks whose chain runs another one (BTN-2187): kept beside the session the skip left
 * (`Shelved.answer`) until the chain is back at the task, then given to that session, or to a new one if it is gone.
 */

/** The user's own words of an answer, for the page and for the chat if the answer comes back. */
export type AnswerWords = Pick<HeldAnswer, 'text' | 'files'>

/** What the page shows of a held answer. */
export type HeldFacts = Pick<HeldAnswer, 'at' | 'text'>

export function heldAnswer(state: ChainState, project: string, task: string): HeldAnswer | undefined {
  return state.shelved[project]?.find((each) => each.task === task)?.answer
}

/** Whether an answer to the task is kept for later instead of refused: its chain skips it, or already keeps one for it. */
export function holdsAnswers(state: ChainState, project: string, task: string): boolean {
  return state.skipped[project]?.includes(task) === true || heldAnswer(state, project, task) !== undefined
}

export function holdAnswer(state: ChainState, project: string, task: string, answer: HeldAnswer): void {
  const shelved = (state.shelved[project] ??= [])
  const entry = shelved.find((each) => each.task === task)
  const held = entry?.answer === undefined ? answer : joined(entry.answer, answer)
  if (entry === undefined) shelved.push({ task, sessionId: answer.sessionId, at: answer.at, reason: 'skip', answer: held })
  else entry.answer = held
  const released = (state.released[project] ??= [])
  if (!released.includes(task)) released.push(task)
}

/** Takes the answer out of the state; its entry stays only for a task the chain has let go. */
export function takeHeld(state: ChainState, project: string, task: string): HeldAnswer | undefined {
  const entry = state.shelved[project]?.find((each) => each.task === task)
  if (entry?.answer === undefined) return undefined
  const { answer } = entry
  delete entry.answer
  if (state.released[project]?.includes(task) !== true) {
    const left = state.shelved[project]!.filter((each) => each !== entry)
    if (left.length === 0) delete state.shelved[project]
    else state.shelved[project] = left
  }
  return answer
}

/** Puts an answer taken out back ahead of what came since. */
export function restoreHeld(state: ChainState, project: string, task: string, answer: HeldAnswer): void {
  const since = takeHeld(state, project, task)
  holdAnswer(state, project, task, answer)
  if (since !== undefined) holdAnswer(state, project, task, since)
  if (laneOf(state, project, task) !== undefined) state.released[project] = state.released[project]!.filter((id) => id !== task)
}

function joined(first: HeldAnswer, then: HeldAnswer): HeldAnswer {
  const both = (...parts: string[]) => parts.map((part) => part.trim()).filter((part) => part !== '').join('\n\n')
  return {
    ...then,
    question: first.question,
    // The question the first answer was for may be the session's still, and the second one says nothing of it.
    ask: then.ask ?? first.ask,
    prompt: `${both(first.prompt, then.prompt)}\n`,
    text: both(first.text, then.text),
    files: [...first.files, ...then.files],
  }
}

/** An answer that goes past the chain while one is held: both in one prompt, the held one first. */
export const withHeld = (held: HeldAnswer | undefined, prompt: string): string => (held === undefined ? prompt : `${held.prompt.trimEnd()}\n\n${prompt}`)

/** The held answer for a session that did not ask: with the question of the one that did. */
export function answerForNew(deps: Pick<DispatcherDeps, 'promptLanguage'>, task: string, answer: HeldAnswer): string {
  return PROMPTS[deps.promptLanguage(task)].heldAnswer(answer.question, answer.prompt.trim())
}

/** The held answers by project and task, as the page shows them: options picked and files sent are only in the prompt. */
export function heldFacts(state: ChainState): Record<string, Record<string, HeldFacts>> {
  const textOf = (answer: HeldAnswer) => (answer.ask !== null || answer.text.trim() === '' ? answer.prompt.trim() : answer.text)
  return Object.fromEntries(Object.entries(state.shelved).flatMap(([project, shelved]) => {
    const held = shelved.flatMap(({ task, answer }) => (answer === undefined ? [] : [[task, { at: answer.at, text: textOf(answer) }] as const]))
    return held.length === 0 ? [] : [[project, Object.fromEntries(held)]]
  }))
}

/**
 * The chain is back at a task with a held answer (invariant 1, exception 6): its session gets it once its turn is over
 * and its account takes a resume. `false` — there is none, the step goes on.
 */
export async function followHeld(
  state: ChainState,
  deps: DispatcherDeps,
  handovers: Pick<TaskMoves, 'deliver'>,
  chain: ActiveChain,
  current: CurrentTask,
): Promise<boolean> {
  const { project } = chain
  const { task } = current
  const { machine } = deps
  const held = heldAnswer(state, project, task)
  if (held === undefined) return false
  const session = machine.handoff(task)
  if (machine.midTurn(task) || session === undefined || session.sessionId !== current.sessionId) return true
  if (deps.blocked(project) !== undefined || machine.sessionBlock(task) !== undefined) return true
  const ask = machine.asked(task)
  // Cleared before the delivery: a restart in its midst must not give the session the answer twice.
  takeHeld(state, project, task)
  deps.save(state)
  // Another question than the one answered: the words are the user's to look at again.
  const moved = ask !== null && ask !== held.ask
  const prompt = session.sessionId === held.sessionId ? held.prompt : answerForNew(deps, task, held)
  if (!moved) deps.log(`chain: ${task}: the kept answer of the user goes to the session ${session.sessionId}`)
  if (!moved && (await handovers.deliver(chain, current, session, prompt, ask, 'answer', true))) return true
  deps.log(`chain: ${task}: the kept answer of the user goes back to the chat: ${moved ? 'the session asks another question' : 'the session did not take it'}`)
  deps.giveBack?.(project, task, session.sessionId, held)
  return true
}
