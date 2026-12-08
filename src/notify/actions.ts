import { randomBytes } from 'node:crypto'
import { switchProblem } from '../account/model.js'
import type { EventDraft } from '../event-log/model.js'
import { notice } from '../notice/notice.js'
import type { AnswerRequest } from '../server-control.js'
import type { ClassifyInput, NotifyAction } from './classify.js'
import type { NotifyChoice } from './texts.js'

/** The actions kept: the newest, and none older than a day — a notification that old has nothing to act on. */
export const ACTIONS_KEPT = 200
export const ACTION_TTL_MS = 24 * 3600_000

type AnswerAction = Extract<NotifyAction, { kind: 'answer' }>

/** The log names a text answer by its start. */
const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= 120 ? line : `${line.slice(0, 119)}…`
}

/** The question is still asked: its session waits on that very `AskUserQuestion`. */
export const askOpen = (action: AnswerAction, sessions: ClassifyInput['sessions']): boolean =>
  sessions.some((session) => session.sessionId === action.sessionId && session.asking && session.ask?.id === action.ask)

export interface IssuedAction {
  id: string
  at: string
  action: NotifyAction
}

export interface ActionDeps {
  /** The state the action is checked against, as it is now. */
  input: () => ClassifyInput
  answer: (request: AnswerRequest) => Promise<void>
  switchTo: (account: string) => Promise<void>
  event: (draft: EventDraft) => void
  /** Keeps the actions over a restart (`notify.actions`). */
  save: (actions: IssuedAction[]) => void
  now?: () => Date
}

/** How an action from a notification went: done, too late (answered elsewhere, account taken), or not known. */
export type ActionOutcome = 'done' | 'closed' | 'unknown'

/**
 * The actions a notification offers (BTN-123): each issued gets a short id a channel sends back with the choice; it is
 * done once, on behalf of the person, after a check that it still holds, and each is written to the event log.
 */
export class NotifyActions {
  private list: IssuedAction[]

  constructor(loaded: IssuedAction[], private readonly deps: ActionDeps) {
    this.list = [...loaded]
  }

  /** The id and the choices of the action: the options of the question, or the one switch. */
  /**
   * The id and the choices of the action: the options of the question, or the one switch; `text` — a question, which
   * may be answered in words too.
   */
  issue(action: NotifyAction, switchLabel: (name: string) => string): { id: string; choices: NotifyChoice[]; text: boolean } {
    const id = randomBytes(9).toString('base64url')
    this.list.push({ id, at: this.now().toISOString(), action })
    this.prune()
    this.deps.save(this.list)
    const choices = action.kind === 'answer' ? action.options.map((label, index) => ({ id: String(index), label })) : [{ id: 'switch', label: switchLabel(action.name) }]
    return { id, choices, text: action.kind === 'answer' }
  }

  /** The action of an id not done yet; `undefined` — done, forgotten or never issued. */
  issued(id: string): NotifyAction | undefined {
    this.prune()
    return this.list.find((each) => each.id === id)?.action
  }

  /** Does the action by the choice; `via` — the channel's name, for the log. */
  async perform(id: string, choice: string, via: string): Promise<ActionOutcome> {
    const issued = this.find(id)
    if (issued === undefined) return 'unknown'
    const { action } = issued
    const label = action.kind === 'answer' ? action.options[Number(choice)] : choice === 'switch' ? action.name : undefined
    if (label === undefined) return 'unknown'
    this.done(issued)
    if (action.kind === 'answer') return this.answer(action, { [action.question]: label }, '', label, via)
    return this.switch(action, label, via)
  }

  /** Answers the question in words, as they are, instead of an option (Telegram's "Answer in text", BTN-2034). */
  async answerText(id: string, text: string, via: string): Promise<ActionOutcome> {
    const issued = this.find(id)
    if (issued?.action.kind !== 'answer' || text.trim() === '') return 'unknown'
    this.done(issued)
    return this.answer(issued.action, {}, text, oneLine(text), via)
  }

  private find(id: string): IssuedAction | undefined {
    this.prune()
    return this.list.find((each) => each.id === id)
  }

  /** Each action is done once, whatever comes of it. */
  private done(issued: IssuedAction): void {
    this.list = this.list.filter((each) => each !== issued)
    this.deps.save(this.list)
  }

  private async answer(action: AnswerAction, answers: Record<string, string>, text: string, label: string, via: string): Promise<ActionOutcome> {
    const place = { view: 'task' as const, project: action.project, task: action.task }
    const params = { what: 'answer' as const, via, choice: label, task: action.task }
    if (!askOpen(action, this.deps.input().sessions)) {
      this.deps.event({ level: 'info', notice: notice('eventLog.notifyAction', { ...params, closed: true }), place })
      return 'closed'
    }
    await this.deps.answer({ project: action.project, task: action.task, sessionId: action.sessionId, ask: action.ask, answers, text, files: [], renew: false })
    this.deps.event({ level: 'info', notice: notice('eventLog.notifyAction', params), place })
    return 'done'
  }

  private async switch(action: Extract<NotifyAction, { kind: 'switch' }>, label: string, via: string): Promise<ActionOutcome> {
    const input = this.deps.input()
    const params = { what: 'switch' as const, via, choice: label, key: action.account }
    if (switchProblem(input.account, action.account) !== undefined) {
      this.deps.event({ level: 'info', notice: notice('eventLog.notifyAction', { ...params, closed: true }), place: { view: 'accounts' } })
      return 'closed'
    }
    await this.deps.switchTo(action.account)
    this.deps.event({ level: 'info', notice: notice('eventLog.notifyAction', params), place: { view: 'accounts' } })
    return 'done'
  }

  private prune(): void {
    const oldest = this.now().getTime() - ACTION_TTL_MS
    this.list = this.list.filter((each) => Date.parse(each.at) >= oldest).slice(-ACTIONS_KEPT)
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }
}
