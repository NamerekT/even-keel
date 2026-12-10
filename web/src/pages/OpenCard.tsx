import { lazy, Suspense } from 'react'
import { useLocation, useMatch, useNavigate, type Location, type NavigateFunction } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { shownWork } from '../../../src/shown-work.js'
import { t } from '../i18n/index.js'
import { hasLiveSession, issueLink, taskProject } from '../state.js'
import { ChunkWait } from '../ui/ChunkWait.js'
import { loadTaskCard } from './chunks.js'

const TaskCard = lazy(async () => ({ default: (await loadTaskCard()).TaskCard }))

/** The address parameter of the open card: `?task=<key>` over whatever page is under it. */
export const CARD_PARAM = 'task'

export interface CardAddress {
  opened: string | null
  /** Opens a task's card as a step of the browser's history, or in place of the open one. */
  open: (task: string) => void
  close: () => void
}

/** The card the address names, opened and closed through the address, so "back" closes it. */
export function cardAddress(location: Location, navigate: NavigateFunction): CardAddress {
  const opened = new URLSearchParams(location.search).get(CARD_PARAM)
  return {
    opened,
    open: (task) => {
      const search = new URLSearchParams(location.search)
      search.set(CARD_PARAM, task)
      navigate({ search: search.toString(), hash: location.hash }, { state: { card: true }, replace: opened !== null })
    },
    close: () => {
      if ((location.state as { card?: boolean } | null)?.card === true) return void navigate(-1)
      const search = new URLSearchParams(location.search)
      search.delete(CARD_PARAM)
      navigate({ search: search.toString(), hash: location.hash }, { replace: true })
    },
  }
}

interface Props {
  state: EvenKeelState
  task: string
  /** Counts the cards opened over a chat (BTN-2027): a change raises this card over the chat. */
  lift?: number
  onOpen: (task: string) => void
  onClose: () => void
  onChanged?: () => void
}

/** A task's card of any project, over the page. */
export function OpenCard({ state, task, lift = 0, onOpen, onClose, onChanged = () => {} }: Props) {
  const project = taskProject(state, task)
  return (
    <Suspense fallback={<ChunkWait size="card" label={t.card.loading} onClose={onClose} />}>
      <TaskCard
        task={task}
        project={project}
        link={issueLink(state.trackerUrls, task)}
        tracker={state.trackers.find((view) => view.projects.includes(project))?.title ?? null}
        refused={state.chain.projects[project]?.refused?.[task] ?? null}
        work={shownWork(state, project, task)}
        live={hasLiveSession(state, task)}
        lift={lift}
        onOpen={onOpen}
        onClose={onClose}
        onChanged={onChanged}
      />
    </Suspense>
  )
}

/** The card over a page that keeps none of its own (BTN-2084): the search bar opens a task from the home page or `/stats`. */
export function PageCard({ state }: { state: EvenKeelState }) {
  const location = useLocation()
  const navigate = useNavigate()
  const projectPage = useMatch('/p/:id') !== null
  if (projectPage) return null
  const card = cardAddress(location, navigate)
  if (card.opened === null) return null
  return <OpenCard state={state} task={card.opened} onOpen={card.open} onClose={card.close} />
}
