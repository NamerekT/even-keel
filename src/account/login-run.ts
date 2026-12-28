import { killTree } from '../agent/process.js'
import { cleanOutput } from './model.js'

/** How long a sign-in CLI gets after SIGTERM before SIGKILL: OpenCode on Linux ignores SIGTERM there (BTN-1969). */
export const LOGIN_KILL_GRACE_MS = 3_000
const LOG_TAIL_CHARS = 800

export interface LoginChild {
  pid?: number | undefined
  exitCode: number | null
  signalCode: NodeJS.Signals | string | null
  kill: () => unknown
  once: (event: 'exit', listener: () => void) => unknown
}

/** How a run that issues a long token ends: the token, else why there is none — the CLI's refusal, or nothing told (`null`). */
export type TokenOutcome = { token: string } | { refusal: string | null }

export interface TokenEvents {
  /** The sign-in page's link, once. */
  url(url: string): void
  end(outcome: TokenOutcome): void
}

/** A token run as a sign-in's process: what stopping it and passing its code need (`Agent.issueToken`). */
export interface TokenProcess extends LoginChild {
  stdin: { write(text: string): unknown }
}

/** Ends a sign-in CLI with its tree: SIGTERM, then SIGKILL to the tree still standing after `graceMs`. */
export function stopLogin(child: LoginChild, graceMs = LOGIN_KILL_GRACE_MS): void {
  const pid = child.pid
  if (pid === undefined) {
    child.kill()
    return
  }
  if (exited(child)) return
  void killTree(pid)
  const timer = setTimeout(() => {
    if (!exited(child)) void killTree(pid, 'SIGKILL')
  }, graceMs)
  timer.unref()
  child.once('exit', () => clearTimeout(timer))
}

function exited(child: LoginChild): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

/** The log line of a sign-in that ended without success: the output tells why a CLI hung or refused (BTN-1969). */
export function loginLogLine(login: { agent: string; method?: string; startedAt: string }, ending: string, raw: string): string {
  const method = login.method === undefined ? '' : ` ${login.method}`
  return `login: ${login.agent}${method} started ${login.startedAt} ${ending}; output: ${loginTail(raw) || '(none)'}`
}

const CURSOR_BACK = /\u001b\[\d*[DG]/g
const SPINNER_FRAME = /^[◐◓◑◒⠀-⣿]\s*/u
const URL_QUERY = /(https?:\/\/[^\s?#]+)[?#]\S*/g
const DEVICE_CODE = /\b[A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+\b/g
const TOKEN = /\b(?:sk-|gh[opsur]_|eyJ)[A-Za-z0-9._-]{8,}|[A-Za-z0-9_+=-]{32,}/g

/** The end of a sign-in's output in one line: a spinner's frames as one line, without device codes, tokens and URL queries. */
export function loginTail(raw: string): string {
  const lines = cleanOutput(raw.replace(CURSOR_BACK, '\n')).split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const kept: string[] = []
  for (const line of lines) {
    if (kept.length > 0 && sameFrame(kept.at(-1)!, line)) kept[kept.length - 1] = line
    else kept.push(line)
  }
  return kept.map(redact).join(' | ').slice(-LOG_TAIL_CHARS)
}

function sameFrame(a: string, b: string): boolean {
  const text = (line: string) => line.replace(SPINNER_FRAME, '').replace(/\.+$/, '')
  return text(a) === text(b)
}

function redact(line: string): string {
  return line.replace(URL_QUERY, '$1?…').replace(DEVICE_CODE, '<code>').replace(TOKEN, '<secret>')
}
