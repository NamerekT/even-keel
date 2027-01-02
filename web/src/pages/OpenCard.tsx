import { useEffect, useRef } from 'react'
import { useLocation, useMatch, useNavigate, type Location, type NavigateFunction } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { shownWork } from '../../../src/shown-work.js'
import { t } from '../i18n/index.js'
import { asksInChat, hasLiveSession, issueLink, taskProject } from '../state.js'
import { LazyWindow } from '../ui/LazyWindow.js'
import type { FieldsStep } from './CardFieldsPanel.js'
import { taskCardChunk } from './chunks.js'
import { chatNamed, talkedTask, useTalk } from './taskChat.js'

/** The address parameter of the open card: `?task=<key>` over whatever page is under it. */
export const CARD_PARAM = 'task'

/** What a step of the history holds: the card was opened by it, the panel of its fields is open. */
interface CardStep {
  card?: boolean
  fields?: boolean
}

const stepOf = (location: Location) => (location.state as CardStep | null) ?? {}

/** Whether the step of the history opened the card, which then lies over the chat the address names (BTN-2792). */
export const cardOnTop = (location: Location): boolean => stepOf(location).card === true

export interface CardAddress {
  opened: string | null
  /** Opens a task's card as a step of the browser's history, or in place of the open one where that one is on top. */
  open: (task: string) => void
  close: () => void
}

/** The card the address names, opened and closed through the address, so "back" closes it. */
export function cardAddress(location: Location, navigate: NavigateFunction): CardAddress {
  const opened = new URLSearchParams(location.search).get(CARD_PARAM)
  const step = stepOf(location)
  return {
    opened,
    open: (task) => {
      const search = new URLSearchParams(location.search)
      search.set(CARD_PARAM, task)
      // A card open under a chat stays there: this one is a new step over the chat, whose ✕ and "back" return to it.
      const fresh = opened === null || (step.card !== true && chatNamed(location))
      navigate({ search: search.toString(), hash: location.hash }, { state: fresh ? { card: true } : step, replace: !fresh })
    },
    close: () => {
      if (step.card === true) return void navigate(step.fields === true ? -2 : -1)
      const search = new URLSearchParams(location.search)
      search.delete(CARD_PARAM)
      navigate({ search: search.toString(), hash: location.hash }, { replace: true })
    },
  }
}

/**
 * The page's own card with the panel of its fields (BTN-2253), which is one more step of the history: a phone's "back"
 * closes the panel and leaves the card. The panel stays open over a linked task's card, whose step back is then still
 * the first task's: that card takes the step's place, as it does without the panel.
 */
export function useCardAddress(): CardAddress & { fields: FieldsStep } {
  const location = useLocation()
  const navigate = useNavigate()
  const address = cardAddress(location, navigate)
  const open = address.opened !== null && stepOf(location).fields === true
  const over = useRef<string | null>(null)
  if (open) over.current = address.opened
  else if (address.opened === null || over.current === address.opened) over.current = null
  const linked = open ? null : over.current
  useEffect(() => {
    if (linked !== null) address.open(linked)
  }, [linked])

  return {
    ...address,
    opened: linked ?? address.opened,
    fields: {
      open,
      show: () => navigate({ search: location.search, hash: location.hash }, { state: { ...stepOf(location), fields: true } }),
      hide: () => navigate(-1),
      restore: () => navigate(1),
    },
  }
}

interface Props {
  state: EvenKeelState
  task: string
  onOpen: (task: string) => void
  onClose: () => void
  fields: FieldsStep
  onChanged?: () => void
}

/** A task's card of any project, over the page. */
export function OpenCard({ state, task, onOpen, onClose, fields, onChanged = () => {} }: Props) {
  const project = taskProject(state, task)
  const location = useLocation()
  const talk = useTalk()
  // Over that very chat, the card goes back to it.
  const toChat = () => (talkedTask(location) === task && location.hash === `#${task}` ? onClose() : talk(project, task))
  return (
    <LazyWindow chunk={taskCardChunk} size="card" label={t.card.loading} onClose={onClose}>
      {(TaskCard) => (
        <TaskCard
          task={task}
          project={project}
          link={issueLink(state.trackerUrls, task)}
          tracker={state.trackers.find((view) => view.projects.includes(project))?.title ?? null}
          refused={state.chain.projects[project]?.refused?.[task] ?? null}
          work={shownWork(state, project, task)}
          live={hasLiveSession(state, task)}
          onChat={asksInChat(state, project, task) ? toChat : null}
          onOpen={onOpen}
          onClose={onClose}
          fields={fields}
          onChanged={onChanged}
        />
      )}
    </LazyWindow>
  )
}

/** The card over a page that keeps none of its own (BTN-2084): the search bar opens a task from the start screen or `/stats`. */
export function PageCard({ state }: { state: EvenKeelState }) {
  const card = useCardAddress()
  const projectPage = useMatch('/p/:id') !== null
  if (projectPage || card.opened === null) return null
  return <OpenCard state={state} task={card.opened} onOpen={card.open} onClose={card.close} fields={card.fields} />
}
