import { createContext, useContext, useEffect, type MouseEvent, type ReactNode } from 'react'
import type { Element } from 'hast'
import { TASK_REF, taskRefParts } from '../pages/cardTaskRefs.js'
import './taskRefs.css'

/**
 * The task keys of a chat's feed (BTN-2027): a key becomes a button only once Even Keel knows its task, open or closed,
 * and the button opens the task's card over the chat. Without a provider every key stays the text it was written as.
 */
export interface TaskRefs {
  /** The prefixes of every project and feed: only a key with one of them is looked up. */
  prefixes: ReadonlySet<string>
  known(task: string): boolean
  /** Looks the keys up, all a render asked for in one request; known and already asked ones are skipped. */
  want(tasks: readonly string[]): void
  open(task: string): void
}

export const TaskRefsContext = createContext<TaskRefs | null>(null)

const keysOf = (text: string, refs: TaskRefs | null): string[] =>
  refs === null ? [] : taskRefParts(text, refs.prefixes).flatMap((part) => (part.type === 'link' ? [part.url] : []))

/** The refs of the feed, after asking for the keys this text names. */
export function useTaskRefs(text: string): TaskRefs | null {
  const refs = useContext(TaskRefsContext)
  const keys = keysOf(text, refs).join('\n')
  const want = refs?.want
  useEffect(() => {
    if (want !== undefined && keys !== '') want(keys.split('\n'))
  }, [want, keys])
  return refs
}

function RefButton({ task, refs, children }: { task: string; refs: TaskRefs; children: ReactNode }) {
  return (
    <button type="button" className="task-ref" onClick={() => refs.open(task)}>
      {children}
    </button>
  )
}

/** A plain text — the user's own message — with its known keys as buttons. */
export function RefText({ text }: { text: string }) {
  const refs = useTaskRefs(text)
  if (refs === null) return text
  return taskRefParts(text, refs.prefixes).map((part, index) => {
    if (part.type === 'text') return part.value
    return refs.known(part.url) ? (
      <RefButton key={index} task={part.url} refs={refs}>
        {part.url}
      </RefButton>
    ) : (
      part.url
    )
  })
}

const isWeb = (href: string | undefined): href is string => href !== undefined && /^(https?|mailto):/i.test(href)

/** A plain left click opens the card; with a modifier the address opens as any link's would. */
const plainClick = (event: MouseEvent) => event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey

/**
 * A link of a session's Markdown. One `remarkTaskRefs` made is a key in the text: a button when known, else the text. An
 * author's link whose whole text is a known key opens the card too, its address kept for a new tab; any other link is
 * the author's: only web and mail addresses open.
 */
export function SessionLink({ href, children, node }: { href?: string | undefined; children?: ReactNode; node?: Element | undefined }) {
  const refs = useContext(TaskRefsContext)
  const made = node?.properties[TASK_REF]
  if (typeof made === 'string') {
    return refs?.known(made) === true ? <RefButton task={made} refs={refs}>{children}</RefButton> : <>{children}</>
  }
  const whole = typeof children === 'string' && keysOf(children, refs)[0] === children ? children : null
  if (refs !== null && whole !== null && refs.known(whole)) {
    if (!isWeb(href)) return <RefButton task={whole} refs={refs}>{children}</RefButton>
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="task-ref"
        onClick={(event) => {
          if (!plainClick(event)) return
          event.preventDefault()
          refs.open(whole)
        }}
      >
        {children}
      </a>
    )
  }
  return isWeb(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  )
}
