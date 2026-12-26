import type { MouseEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { isOwnName } from '../../../src/chain/fix.js'
import { t } from '../i18n/index.js'
import { CARD_PARAM, cardAddress } from '../pages/OpenCard.js'
import { projectPath } from '../projectLookup.js'
import { ChatIcon } from '../ui/icons.js'

/** Whose chat a row opens: `sessionId` where the finding names the session, else the task's sessions are looked up. */
export interface ChatOf {
  task: string | null
  title: string | null
  sessionId?: string
}

/**
 * A task's key that opens its card over the page and whatever window is on it; Ctrl/Cmd+click and the middle button open
 * the project's page with the card in a new tab. A fix of main or a carry has no card: its name stays text.
 */
export function TaskLink({ task, project, className }: { task: string; project: string; className: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  if (isOwnName(task)) return <>{task}</>
  const open = (event: MouseEvent) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    cardAddress(location, navigate).open(task)
  }
  return (
    <Link className={className} to={{ pathname: projectPath(project), search: `?${CARD_PARAM}=${encodeURIComponent(task)}` }} title={t.leaks.advice.openTask} onClick={open}>
      {task}
    </Link>
  )
}

/** The task of an advice table's row: its key and the button of its chat, its title under them. */
export function TaskCell({ of, project, onChat }: { of: ChatOf; project: string; onChat: (of: ChatOf) => void }) {
  const label = of.sessionId === undefined ? t.leaks.advice.openSessions : t.leaks.advice.openChat
  return (
    <div className="leaks-task">
      <div className="leaks-task__head">
        {of.task === null ? <span className="leaks-task__none">{t.leaks.advice.noTask}</span> : <TaskLink task={of.task} project={project} className="leaks-task__key" />}
        <button type="button" className="icon-button icon-button--dense leaks-task__chat" aria-label={label} title={label} onClick={() => onChat(of)}>
          <ChatIcon />
        </button>
      </div>
      {of.title !== null && (
        <span className="leaks-task__title" title={of.title}>
          {of.title}
        </span>
      )}
    </div>
  )
}
