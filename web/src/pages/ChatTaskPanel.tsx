import { useEffect, useState, type ReactNode } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { TaskCard as Card } from '../../../src/tracker/card.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { Loader } from '../ui/Loader.js'
import { stillMotion } from '../ui/landing.js'
import { useLoader } from '../ui/loaderPhase.js'
import { Segmented } from '../stats/common.js'
import { PrevIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { Attachments } from './Attachments.js'
import { recallCard, rememberCard } from './cardMemory.js'
import { CardJournal } from './CardJournal.js'
import { StatusPill, useCardMarkdown } from './CardText.js'
import './card.css'
import './cardMain.css'
import './cardSide.css'
import './chatTask.css'
import '../stats/overview.css'

const OPEN_KEY = 'even-keel.chat.taskPanel'

export interface TaskPanelOpen {
  open: boolean
  /** Closed but still sliding out: the panel stays on the page until `left`. */
  leaving: boolean
  /** It goes because the side panel opened: it leaves as the column it was, or the feed would jump over by its width. */
  yields: boolean
  /** Opened or closed by a press in this window: it slides; a chat that opens with its panel shows it at once. */
  moved: boolean
  choose: (open: boolean) => void
  left: () => void
}

/**
 * Whether the chat opens with its task panel, remembered in the browser: the chat opens as it was last left. With `over`,
 * beside an open side panel (BTN-2219), it lies over the chat, shut until asked for, and that is not remembered.
 */
export function useTaskPanelOpen(over: boolean): TaskPanelOpen {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) === 'open'
    } catch {
      return false
    }
  })
  const [overOpen, setOverOpen] = useState(false)
  const [stood, setStood] = useState(over)
  const [leaving, setLeaving] = useState(false)
  const [yields, setYields] = useState(false)
  const [moved, setMoved] = useState(false)
  if (stood !== over) {
    const was = stood ? overOpen : open
    const goes = was && !(over ? false : open) && !stillMotion()
    setStood(over)
    setOverOpen(false)
    setMoved(true)
    setLeaving(goes)
    setYields(goes && over)
  }
  const choose = (next: boolean) => {
    if (over) setOverOpen(next)
    else setOpen(next)
    setMoved(true)
    setYields(false)
    // Without motion no transition ends to take the panel off the page.
    setLeaving(!next && !stillMotion())
    if (over) return
    try {
      localStorage.setItem(OPEN_KEY, next ? 'open' : 'closed')
    } catch {}
  }
  return { open: over ? overOpen : open, leaving, yields, moved, choose, left: () => setLeaving(false) }
}

/** What the panel shows: the task's card or the session's checks (BTN-1304). */
export type PanelTab = 'task' | 'checks'

const TAB_KEY = 'even-keel.chat.taskPanelTab'

/** The panel's tab, remembered in the browser for every chat (BTN-2506): a chat opens on the one last chosen. */
export function usePanelTab(): readonly [PanelTab, (tab: PanelTab) => void] {
  const [tab, setTab] = useState<PanelTab>(() => {
    try {
      return localStorage.getItem(TAB_KEY) === 'checks' ? 'checks' : 'task'
    } catch {
      return 'task'
    }
  })
  const choose = (next: PanelTab) => {
    setTab(next)
    try {
      localStorage.setItem(TAB_KEY, next)
    } catch {}
  }
  return [tab, choose]
}

interface Props {
  /** The task's project GUID: the card is remembered by it, as the full card's. */
  project: string
  /** `null` — a chat with no card (a fix of main): the panel holds only the checks. */
  task: string | null
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  /** The checks tab's content, and whether its last run of some kind failed: the tab's red mark. */
  checks: ReactNode
  failed: boolean
  /** On a phone the panel is a screen over the chat: its head names the chat and leads back to it. */
  screen?: { title: ReactNode; onBack: () => void }
  /** Changes when the session's turn moves on: a session that wrote to its task is read anew. */
  beat: string
  /** Closes the chat and opens the full card of `task`, or of a task the text links to. */
  onCard: (task: string) => void
  /** Slides in as it appears. */
  slide: boolean
  /** Closed and sliding out; `onLeft` once it is out. */
  leaving: boolean
  yields?: boolean
  onLeft: () => void
}

/**
 * The chat window's task panel (BTN-891): the card's title, status, description, attachments and comments, read only —
 * the task is edited and commented on in its full card, the button at the bottom.
 */
export function ChatTaskPanel({ project, task, tab, onTab, checks, failed, screen, beat, onCard, slide, leaving, yields = false, onLeft }: Props) {
  const { card: load, state } = useLive()
  const [card, setCard] = useState<Card | null | undefined>(() => (task === null ? null : recallCard(project, task)))
  const [error, setError] = useState<Notice | null>(null)
  // Read anew as the full card is: when the poll brings the task changed, and when the session's turn moves on.
  const row = JSON.stringify(state?.tasks.find((each) => each.project === project && each.id === task) ?? null)
  const phase = useLoader(task !== null && card === undefined && error === null)
  const markdown = useCardMarkdown(state, onCard, card?.attachments ?? [])
  const shown: PanelTab = task === null ? 'checks' : tab
  const text = t.session.chat.checks

  useEffect(() => {
    if (task === null) return
    let live = true
    load(task).then(
      (answer) => {
        rememberCard(project, task, answer)
        if (!live) return
        setCard(answer)
        setError(null)
      },
      (reason: unknown) => live && setError(noticeOf(reason)),
    )
    return () => {
      live = false
    }
  }, [project, task, row, beat])

  return (
    <aside
      className={`chat-task${slide ? ' chat-task--slide' : ''}${leaving ? ' chat-task--leaving' : ''}${yields ? ' chat-task--yields' : ''}${screen === undefined ? '' : ' chat-task--screen'}`}
      aria-label={task === null ? text.panel : t.session.chat.task.panel(task)}
      inert={leaving}
      onTransitionEnd={(event) => {
        if (leaving && event.target === event.currentTarget && event.propertyName === 'width') onLeft()
      }}
    >
      {screen !== undefined && (
        <header className="chat-task__screen-head">
          <button type="button" className="panel__close chat-task__back" aria-label={text.back} onClick={screen.onBack}>
            <PrevIcon />
          </button>
          <span className="chat-task__screen-title">{screen.title}</span>
        </header>
      )}
      {task !== null && (
        <div className="chat-task__tabs">
          <Segmented
            label={text.tabs}
            value={shown}
            onChange={onTab}
            options={[
              ['task', text.task],
              ['checks', <>{text.tab}{failed && <span className="chat-checks__mark" aria-hidden="true" />}</>, failed ? `${text.tab}: ${text.failedMark}` : text.tab],
            ]}
          />
        </div>
      )}
      <div className="chat-task__scroll">
        {shown === 'checks' ? (
          checks
        ) : phase !== 'done' ? (
          <Loader phase={phase} label={t.card.loading} fit="fill" />
        ) : (
          <>
            {error !== null && <p className="notice notice--error">{say(error)}</p>}
            {card === null && <p className="placeholder">{t.card.none}</p>}
            {card != null && (
              <>
                <header className="chat-task__head">
                  <StatusPill status={card.status} />
                  <h3 className="chat-task__title">{card.title}</h3>
                </header>
                <section className="task-card__section">
                  <h4 className="task-card__heading">{t.card.description}</h4>
                  {card.description.trim() === '' ? <p className="placeholder">{t.card.noDescription}</p> : markdown.render(card.description)}
                </section>
                {card.attachments.length > 0 && <Attachments task={card.id} items={card.attachments} editor={null} />}
                <CardJournal key={card.id} task={card.id} comments={card.comments} history={card.history} editor={null} {...markdown} />
              </>
            )}
          </>
        )}
      </div>
      {task !== null && shown === 'task' && (
        <footer className="chat-task__foot">
          <Tipped tip={t.session.chat.task.openCardTip} align="start">
            <button type="button" className="button" onClick={() => onCard(task)}>
              {t.session.chat.task.openCard}
            </button>
          </Tipped>
        </footer>
      )}
    </aside>
  )
}
