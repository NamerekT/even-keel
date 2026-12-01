import type { Readable, Writable } from 'node:stream'
import { stripAnsi } from '../ansi.js'

/** Copilot's sign-in asks GitHub.com or Enterprise first; Enter takes GitHub.com. */
export const COPILOT_QUESTION = 'Select GitHub deployment type'
const SEEN_CHARS = 4096

interface Prompted {
  stdout: Readable
  stderr: Readable
  stdin: Writable
}

/**
 * Sends Enter once `question` is on screen. A blind Enter by a timer gets lost on a folder's first runs both when it
 * comes before the question and when it comes a couple of seconds after it (seen on OpenCode 1.19.5, BTN-1969).
 */
export function answerOnQuestion(child: Prompted, question: string): void {
  let seen = ''
  const read = (chunk: Buffer) => {
    seen = (seen + chunk.toString('utf8')).slice(-SEEN_CHARS)
    if (!stripAnsi(seen).includes(question)) return
    child.stdout.off('data', read)
    child.stderr.off('data', read)
    child.stdin.write('\r')
  }
  child.stdout.on('data', read)
  child.stderr.on('data', read)
}
