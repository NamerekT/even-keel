import { statusLineIn } from '../badge/status.js'

/** The marks a session leaves in its last message: a checkpoint, a handoff note, a pull request, no changes, another machine. */

/** The most of a session's last message that is kept: an answer goes to the tracker as one comment (BTN-883). */
export const MESSAGE_LIMIT = 30_000

// The path is optional (BTN-1046): a note kept through `handoff_write` has none.
const CHECKPOINT_LINE = /^[`*_]*CHECKPOINT:[`*_]*(?:\s*[`*_]*([^`*\s][^`*]*?))?[`*_]*$/
/** The first line of a handoff note given as the turn's last message (BTN-2124), as the checkpoint request names it. */
export const NOTE_HEAD = '# Handoff note'
const NOTE_HEAD_LINE = /^(?:#{1,6}[ \t]*|[*_]{1,3})Handoff note(?![A-Za-z])/i
/** The head after an intro (BTN-2180): the whole line, so that a sentence or a section that begins with the words is none. */
const NOTE_HEAD_ALONE = /^ {0,3}(?:#{1,6}[ \t]*Handoff note(?:[ \t]*[:(—–].*|[ \t]+-.*)?|([*_]{1,3})Handoff note:?\1:?)\s*$/i
/** The most text before the head that is still a note's intro; past it the message is a report. */
const NOTE_INTRO_LIMIT = 1000
const FENCE_OPEN = /^ {0,3}(`{3,}(?!.*`)|~{3,})/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/
/** As much of a note as the hub keeps (`HANDOFF_NOTE_LIMIT`). */
const NOTE_LIMIT = 512 * 1024
const PULL_REQUEST_LINE = /^[`*_]*PULL REQUEST:[`*_]*\s*[`*_]*([^`*\s][^`*]*?)[`*_]*$/
const NO_CHANGES_LINE = /^([`*_]*)NO CHANGES:([`*_]*)(.*)$/
// The mark of a project without git (BTN-883); what follows it is optional.
const TASK_DONE_LINE = /^([`*_]*)TASK DONE(?::|(?=[`*_]*$))([`*_]*)(.*)$/

const CHANGE_MACHINE_LINE = /^([`*_]*)CHANGE MACHINE:([`*_]*)(.*)$/
/** Between the machine and the reason: a long dash, or a hyphen with spaces around it — a machine's name has hyphens of its own. */
const REASON_DASH = /\s*[—–]\s*|\s+--?\s+/

/** What a session on the wrong machine asks for by its last line (BTN-2513): a system or a machine by its name. */
export interface MachineMark {
  /** `''` — the line names none. */
  to: string
  /** `''` — none given. */
  why: string
}

/** The note path a response's last line `CHECKPOINT: <path>` names; `''` — the bare line of a note kept with Even Keel. */
export function checkpointOf(text: string): string | null {
  const found = CHECKPOINT_LINE.exec(lastLine(text))
  return found === null ? null : (found[1] ?? '')
}

/**
 * The handoff note a response gives as its text (BTN-2124): from the head `NOTE_HEAD` in any markdown to the end, without
 * a short intro before the head (BTN-2180) and the closing `CHECKPOINT` line. Null — not a note, or only the head.
 * Not cut to `MESSAGE_LIMIT`: the whole note goes into the next session's prompt. The `Stop` hook has the same rule
 * (`isMessageNote` in plugins/agent-bridge/hooks/handoff.mjs).
 */
export function messageNoteOf(text: string): string | null {
  const lines = text.trim().split('\n')
  const head = noteHeadAt(lines)
  if (head < 0) return null
  const body = lines.slice(head, checkpointOf(text) === null ? lines.length : -1)
  return body.slice(1).join('').trim() === '' ? null : body.join('\n').trim().slice(0, NOTE_LIMIT)
}

/** The line of a note's head: the first one, a `status: …` line aside, or one after a short intro, outside code blocks. */
function noteHeadAt(lines: string[]): number {
  const first = lines.findIndex((line) => line.trim() !== '' && statusLineIn(line) === null)
  if (first >= 0 && NOTE_HEAD_LINE.test(lines[first]!.trim())) return first
  let fence: string | null = null
  let intro = 0
  for (const [i, line] of lines.entries()) {
    if (fence !== null) {
      if (FENCE_CLOSE.exec(line)?.[1]?.startsWith(fence)) fence = null
    } else if (NOTE_HEAD_ALONE.test(line)) return i
    else fence = FENCE_OPEN.exec(line)?.[1] ?? null
    intro += line.length + 1
    if (intro > NOTE_INTRO_LIMIT) return -1
  }
  return -1
}

/** The path a response's last line `PULL REQUEST: <path>` names. */
export function pullRequestOf(text: string): string | null {
  return PULL_REQUEST_LINE.exec(lastLine(text))?.[1] ?? null
}

/**
 * The reason a response's last line `NO CHANGES: <why>` gives, without the markdown wrapped around the line. The last
 * line `TASK DONE` of a project without git (BTN-883) is the same mark, with or without `: <summary>`.
 */
export function noChangesOf(text: string): string | null {
  const line = lastLine(text)
  const found = NO_CHANGES_LINE.exec(line) ?? TASK_DONE_LINE.exec(line)
  return found === null ? null : afterMark(found)
}

/** The machine and the reason of a response's last line `CHANGE MACHINE: <system or machine> — <why>` (BTN-2513). */
export function changeMachineOf(text: string): MachineMark | null {
  const found = CHANGE_MACHINE_LINE.exec(lastLine(text))
  if (found === null) return null
  const said = afterMark(found)
  const dash = REASON_DASH.exec(said)
  const [to, why] = dash === null ? [said, ''] : [said.slice(0, dash.index), said.slice(dash.index + dash[0].length)]
  return { to: to.replace(/^[\s`*_"«]+|[\s`*_"».]+$/g, ''), why: why.trim() }
}

/** What a mark's line says after the mark, without the markdown that wraps the whole line. */
function afterMark([, open = '', close = '', rest = '']: RegExpExecArray): string {
  const said = rest.trim()
  return open !== '' && close === '' && said.endsWith(open) ? said.slice(0, -open.length).trim() : said
}

/** A marked message without its mark line: the answer a project without git puts on the task (BTN-883). */
export function withoutMark(text: string): string {
  return noChangesOf(text) === null ? text.trim() : text.trimEnd().split('\n').slice(0, -1).join('\n').trim()
}

function lastLine(text: string): string {
  return (text.trimEnd().split('\n').pop() ?? '').trim()
}
