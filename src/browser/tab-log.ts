import { chatKey } from './app-name.js'
import type { Caller } from './host.js'

/**
 * The `tab:` lines of the log: the life of every tab, a line an event, found by one search for the project, the task or
 * chat and the tab's name (BTN-2573, `docs/browser/live.md`). Nothing of a page's content or of what a person typed.
 */

/** A tool's refusal is cut to this. */
const REFUSAL = 300
/** A page file of a session: its host is the only key to the folder, so it is not written. */
const SESSION_FILE = /^[0-9a-f]{32}\.localhost$/

export function tabLine({ project, task, chat }: Caller, name: string, event: string): string {
  return `tab: ${project || '-'} ${task ?? chat ?? '-'} ${name}: ${cleaned(event)}`
}

/** Whether the line is of a tab of one of these callers, as `callerKey`. */
export const isTabLineOf = (line: string, callers: Iterable<string>): boolean =>
  [...callers].some((key) => line.startsWith(`tab: ${key.slice(0, key.indexOf('/'))} ${key.slice(key.indexOf('/') + 1)} `))

export const callerOfKey = (key: string): Caller => {
  const at = key.indexOf('/')
  return { project: key.slice(0, at), task: key.slice(at + 1) }
}

/** The site and the path of an address: a query and a fragment may hold a token. */
export function shownAddress(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'an address that does not read'
  }
  if (SESSION_FILE.test(url.hostname)) return `a session's file ${url.pathname}`
  if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'ws:' || url.protocol === 'wss:') return `${url.protocol}//${url.host}${url.pathname}`
  return url.protocol === 'file:' ? `file:${url.pathname}` : raw === 'about:blank' ? raw : url.protocol
}

/** The first line of a text, its addresses without what may hold a token. */
export function cleaned(text: string): string {
  return (text.split('\n', 1)[0] ?? '').replace(/\b(?:https?|wss?|file|data|blob):[^\s"'<>]+/g, (found) => {
    const tail = /[).,;:]+$/.exec(found)?.[0] ?? ''
    return shownAddress(found.slice(0, found.length - tail.length)) + tail
  })
}

export const refusalOf = (text: string): string => cleaned(text).slice(0, REFUSAL)

export const keyOf = ({ project, task, chat }: Caller): string => chatKey(project, task ?? chat ?? '')
