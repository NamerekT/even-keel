import type { MouseEvent, ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { isOwnName } from '../../../src/chain/fix.js'
import { t } from '../i18n/index.js'
import { CARD_PARAM, cardAddress } from '../pages/OpenCard.js'
import type { OpenAt } from '../pages/feedJump.js'
import { projectPath } from '../projectLookup.js'

/** Whose chat a row opens: `sessionId` where the finding names the session, else the task's sessions are looked up. */
export interface ChatOf {
  task: string | null
  title: string | null
  sessionId?: string
  /** Where that session's chat opens; without it at its end. */
  at?: OpenAt
}

/** A fix of main or a carry has no card. */
export const hasCard = (task: string | null): task is string => task !== null && !isOwnName(task)

interface Props {
  task: string
  /** The project's id. */
  project: string
  className: string
  title?: string
  /** The task's key without it. */
  children?: ReactNode
}

/**
 * Opens a task's card over the page and whatever window is on it; Ctrl/Cmd+click and the middle button open the
 * project's page with the card in a new tab. The name of a task without a card stays text.
 */
export function TaskLink({ task, project, className, title = t.leaks.advice.openTask, children = task }: Props) {
  const location = useLocation()
  const navigate = useNavigate()
  if (!hasCard(task)) return <>{task}</>
  const open = (event: MouseEvent) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    cardAddress(location, navigate).open(task)
  }
  return (
    <Link className={className} to={{ pathname: projectPath(project), search: `?${CARD_PARAM}=${encodeURIComponent(task)}` }} title={title} onClick={open}>
      {children}
    </Link>
  )
}
