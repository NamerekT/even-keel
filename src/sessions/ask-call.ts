import { questionsOf, type Ask } from './ask.js'
import type { FeedLine } from './transcript.js'

/** `ask_user` of the tasks server alone, by whatever name the agent gives an MCP tool (`mcp__…__`, `server_`, `server.`). */
const ASK_CALL = /(?:^|[_.])tasks(?:__|_|\.)ask_user$/

export const isAskCall = (name: string): boolean => ASK_CALL.test(name)

/**
 * The question a session asked through the tasks server's `ask_user` (BTN-2138), as a transcript fold keeps it: open
 * from a call that went through until the next prompt, which answers it. The calls of one turn make one card, under the
 * id of the last one, so the page shows one question and one line of it.
 */
export class AskCalls {
  private asked: Ask | null = null
  private line: FeedLine | undefined

  get open(): Ask | null {
    return this.asked
  }

  /** A finished call that was not refused; `line` — its tool line in a whole feed, which carries the question. */
  called(id: string, name: string, input: Record<string, unknown>, line?: FeedLine): void {
    if (!isAskCall(name)) return
    const questions = questionsOf(input)
    if (questions.length === 0) return
    const texts = new Set(questions.map((each) => each.question))
    const before = this.asked?.questions.filter((each) => !texts.has(each.question)) ?? []
    this.asked = { id, questions: [...before, ...questions] }
    if (this.line !== undefined) delete this.line.ask
    this.line = line
    if (line !== undefined) line.ask = this.asked
  }

  /** The question the user's prompt answers; nothing is open after it. */
  take(): Ask | null {
    const asked = this.asked
    this.asked = null
    this.line = undefined
    return asked
  }
}
