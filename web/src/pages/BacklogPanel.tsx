import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import type { TaskWork } from '../../../src/state.js'
import type { Task } from '../../../src/tracker/model.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { DescriptionsSwitch } from '../search/DescriptionsSwitch.js'
import { TrackerLine } from '../search/TrackerLine.js'
import { useDescriptionsSwitch } from '../search/useRemote.js'
import type { ReadyButton, TaskLinks } from '../state.js'
import { Glide } from '../ui/Glide.js'
import { CloseIcon, FlagIcon, IntoChainIcon, SearchIcon, StackIcon } from '../ui/icons.js'
import { stillMotion } from '../ui/landing.js'
import { Links } from '../ui/Links.js'
import { OrderGlide } from '../ui/OrderGlide.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { FoundText } from '../ui/FoundText.js'
import { foundPieces, searchWords } from '../ui/foundPieces.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf } from '../ui/portion.js'
import { PriorityIcon } from '../ui/Priority.js'
import type { RunLook } from '../ui/runLabel.js'
import { RunLabelTag } from '../ui/RunLabelTag.js'
import { Tipped } from '../ui/Tipped.js'
import { HelpTip } from './settingsParts.js'
import { WorkChip } from '../ui/WorkChip.js'
import { BACKLOG_PLACE } from '../ui/addGhost.js'
import { AddGhost } from './AddGhost.js'
import { sortBacklog, useBacklogOrder } from './backlogOrder.js'
import { OrderSwitch } from './OrderSwitch.js'
import { searchBacklog } from './backlogSearch.js'
import { CardError } from './CardError.js'
import { SEG_CLASS, type ChipLook } from './chipLook.js'
import { useBacklogDescriptions } from './useBacklogDescriptions.js'
import '../stats/overview.css'
import './backlog.css'

/** The address hash that opens the backlog panel; a task id never equals it. */
export const BACKLOG_HASH = 'backlog'

/** `.backlog__row--leaving` in backlog.css: the slide and the fold after it. */
const LEAVE_MS = 480

/** A tag in the head row, a tab on the side column's card, or a segment showing only the count. */
const BACKLOG_CLASS: Record<ChipLook, string> = { tag: 'tag tag--backlog', tab: 'side-tab side-tab--wide', seg: SEG_CLASS }

interface ChipProps {
  count: number
  open: boolean
  look?: ChipLook
  /** One of the backlog's tasks has work in its folder that main does not (BTN-298): the count's plaque turns red. */
  work?: boolean
  /** Shown at a count of 0 too: the built-in tracker's backlog is where its tasks are made (BTN-770). */
  always?: boolean
  onToggle: () => void
}

export function BacklogChip({ count, open, look = 'tag', work = false, always = false, onToggle }: ChipProps) {
  if (count === 0 && !always) return null
  const seg = look === 'seg'
  return (
    <button
      type="button"
      className={BACKLOG_CLASS[look]}
      aria-expanded={open}
      aria-label={seg ? t.project.backlog(count) : undefined}
      title={work ? `${t.project.backlogHint}\n${t.chain.work.backlog}` : t.project.backlogHint}
      onClick={onToggle}
    >
      <StackIcon />
      {!seg && t.project.backlogTab}
      <span className={work ? 'count-badge count-badge--work' : 'count-badge'}>{count}</span>
    </button>
  )
}

interface Props {
  /** The project's id: the search by descriptions asks its trackers. */
  project: string
  /** A tracker of the project searches descriptions: the field shows the switch. */
  describes?: boolean
  tasks: Task[]
  /** What the task's sessions run on where its card set it; `null` — as the project says. */
  runOf: (task: string) => RunLook | null
  /** The work left in the tasks' folders, by task. */
  works: Record<string, TaskWork>
  /** The task's "Into the chain" button, `null` for none. */
  ready: (task: Task) => ReadyButton | null
  links: (task: string) => TaskLinks
  onCard: (task: string) => void
  onClose: () => void
  /** The task whose Todo button is pointed at, `null` when none is. */
  onPoint: (task: string | null) => void
  /** The task whose row slides out on its way into the chain. */
  leaving: string | null
  onMove: (task: Task) => void
  /** The Todo command for the task has been answered. */
  onSettled: (task: string) => void
  /** The project's GUID when it is on the built-in tracker: a ghost on top makes a backlog task; `null` — another tracker. */
  adding?: string | null
  /** The tasks an outsider changed the text of after their entry label (`ProjectOrder.changed`): a mark says why they wait. */
  changed?: readonly string[]
}

export function BacklogPanel({ project, describes = false, tasks, runOf, works, ready: buttonOf, links, onCard, onClose, onPoint, leaving, onMove, onSettled, adding = null, changed = [] }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const { send, sending, failure } = useCommand()
  const point = useRef(onPoint)
  point.current = onPoint
  const [out, setOut] = useState<{ task: Task; index: number } | null>(null)
  // The task the service refused to put into the chain: its row unfolds where it left from.
  const [back, setBack] = useState<string | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  // The tasks there as the panel opened: one that comes later unfolds into its place, as a new block of the chain does.
  const known = useRef<ReadonlySet<string> | null>(null)
  known.current ??= new Set(tasks.map((task) => task.id))
  const mixed = new Set(tasks.map((task) => task.status.name)).size > 1
  const [order, setOrder] = useBacklogOrder()
  const [query, setQuery] = useState('')
  /** The portions opened past the first one (BTN-2795). */
  const [steps, setSteps] = useState(0)
  const portion = usePageSize()
  const words = searchWords(query)
  const searching = words.length > 0
  const [descriptions, setDescriptions] = useDescriptionsSwitch()
  const remote = useBacklogDescriptions(query, project, tasks, describes && descriptions)
  const found = searchBacklog(sortBacklog(tasks, order), query, runOf, remote.snippets)
  // The row finishes sliding out even when the chain takes the task before it is gone.
  const rows =
    out === null || found.some((task) => task.id === out.task.id) ? found : [...found.slice(0, out.index), out.task, ...found.slice(out.index)]
  const page = portionOf(rows.length, steps, portion)
  const shown = rows.slice(0, page.shown)
  const search = (text: string) => {
    setQuery(text)
    setSteps(0)
  }
  const queryRef = useRef(query)
  queryRef.current = query

  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [])
  useEffect(() => () => point.current(null), [])
  useEffect(() => {
    if (out === null) return
    const timer = setTimeout(() => setOut(null), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [out])

  // mousemove, not mouseenter: Chrome fires a synthetic enter when the row under a still cursor disappears.
  const pointAt = (event: SyntheticEvent) => onPoint((event.target as HTMLElement).closest<HTMLElement>('[data-ready]')?.dataset.ready ?? null)
  const ready = (task: Task, row: HTMLElement | null) => {
    // Without motion nothing folds, and no animation's end would take the height off a row that came back.
    if (row !== null && !stillMotion()) {
      row.style.setProperty('--row-height', `${row.offsetHeight}px`)
      // The fold starts from the height of the last layout.
      void row.offsetHeight
    }
    setBack(null)
    setOut({ task, index: found.indexOf(task) })
    onMove(task)
    void send('task/ready', { task: task.id }).then((ok) => {
      if (!ok) {
        setOut(null)
        setBack(task.id)
      }
      onSettled(task.id)
    })
  }

  // Escape clears a search first and closes the panel only when there is none.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]') !== null) return
      if (queryRef.current === '') return onClose()
      setQuery('')
      setSteps(0)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside className="panel backlog" aria-label={t.project.backlog(tasks.length)}>
      <header className="panel__head">
        <h2 className="panel__task backlog__title">
          <span className="backlog__title-text">
            <StackIcon />
            {t.project.backlog(tasks.length)}
            <HelpTip text={t.project.backlogHint} align="start" />
          </span>
          {searching && <span className="backlog__found">{t.project.backlogFound(found.length, tasks.length)}</span>}
        </h2>
        <OrderSwitch
          value={order}
          label={t.project.backlogOrder}
          onChange={setOrder}
        />
        <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closePanel} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <SearchField value={query} onChange={search} descriptions={describes ? { on: descriptions, set: setDescriptions } : null} />
      <Glide className="backlog__remote">
        {/* One height for the wait and the answer: the list moves only as the search starts and ends. */}
        {remote.asking && (
          <div className="backlog__remote-line">
            <TrackerLine remote={remote} />
          </div>
        )}
      </Glide>
      <CardError error={failure} />
      <ol
        ref={listRef}
        className={shown.some((task) => buttonOf(task) !== null) ? 'backlog__list backlog__list--ready' : 'backlog__list'}
        onMouseMove={pointAt}
        onFocus={pointAt}
        onMouseLeave={() => onPoint(null)}
        onBlur={() => onPoint(null)}
      >
        {adding !== null && (
          <li className="backlog__add">
            <AddGhost project={adding} place={BACKLOG_PLACE} label={t.chain.add.task} onCard={onCard} />
          </li>
        )}
        {shown.map((task) => {
          const run = runOf(task.id)
          const button = buttonOf(task)
          const reason = button?.refused ?? null
          const gone = task.id === leaving || task.id === out?.task.id
          return (
            <li
              key={task.id}
              {...pressBlock}
              data-task={task.id}
              data-glide={task.id}
              className={`backlog__row backlog__row--${task.priority}${gone ? ' backlog__row--leaving' : task.id === back ? ' backlog__row--back' : known.current?.has(task.id) === false ? ' backlog__row--new' : ''}`}
              onAnimationEnd={(event) => event.target === event.currentTarget && event.currentTarget.style.removeProperty('--row-height')}
            >
              {button !== null && (
                <button
                  type="button"
                  className={reason === null ? 'backlog__ready' : 'backlog__ready backlog__ready--refused'}
                  disabled={sending || reason !== null}
                  aria-label={t.card.ready}
                  title={reason === null ? undefined : t.chain.readyRefused(say(reason))}
                  data-ready={reason === null ? task.id : undefined}
                  onClick={(event) => ready(task, event.currentTarget.closest('li'))}
                >
                  <IntoChainIcon />
                </button>
              )}
              <div className="backlog__meta">
                <span className="backlog__priority" title={`${t.card.priority}: ${t.card.priorities[task.priority]}`}>
                  <PriorityIcon priority={task.priority} />
                </span>
                {/* A press anywhere on the row opens the card, which links to the tracker. */}
                <button {...pressKey} type="button" className="backlog__key" title={t.chain.openCard} onClick={() => onCard(task.id)}>
                  <FoundText text={task.id} words={words} />
                </button>
                {task.parent !== null && (
                  <span className="backlog__parent" title={t.card.parent}>
                    ↳ {task.parent}
                  </span>
                )}
                {run !== null && <RunLabelTag run={run} found={words} />}
                {mixed && <span className="backlog__status">{task.status.name}</span>}
                <span
                  className={task.milestone === null ? 'backlog__milestone backlog__milestone--none' : 'backlog__milestone'}
                  title={`${t.card.milestone}: ${task.milestone?.label ?? t.chain.noMilestone}`}
                >
                  <FlagIcon />
                  <span className="backlog__milestone-name">{task.milestone === null ? t.chain.noMilestone : <FoundText text={task.milestone.label} words={words} />}</span>
                </span>
                {works[task.id] !== undefined && (
                  <span className="backlog__tail">
                    <WorkChip work={works[task.id]!} />
                  </span>
                )}
              </div>
              <Links links={links(task.id)} onCard={onCard} stack />
              <p className="backlog__name">
                {/* Before the text it is about, and off the meta line, whose run and milestone already share it tightly. */}
                {changed.includes(task.id) && (
                  <Tipped tip={t.chain.changedTip} focusable inline className="backlog__changed">
                    <span className="chip chip--changed">{t.chain.changed}</span>
                  </Tipped>
                )}
                <FoundText text={task.title} words={words} />
                {remote.snippets.has(task.id) && <Snippet text={remote.snippets.get(task.id)!} words={words} />}
              </p>
            </li>
          )
        })}
      </ol>
      <OrderGlide list={listRef} order={order} />
      {searching && rows.length === 0 && !remote.waiting && <p className="placeholder backlog__nothing">{t.project.backlogNothing}</p>}
      <ListFoot
        shown={page.shown}
        next={page.next}
        collapsible={page.collapsible}
        tip={t.listFoot.hidden(rows.length - page.shown)}
        onMore={() => setSteps(steps + 1)}
        onCollapse={() => setSteps(0)}
      />
    </aside>
  )
}

/** The piece of a description the tracker matched; "in description" where it gives no text or one without the words. */
function Snippet({ text, words }: { text: string | null; words: readonly string[] }) {
  const holds = text !== null && foundPieces(text, words).some((piece) => piece.hit)
  return (
    <span className="backlog__snippet">
      {!holds && <span className="backlog__where">{t.search.inDescription}</span>}
      {text !== null && <FoundText text={text} words={words} />}
    </span>
  )
}

interface SearchFieldProps {
  value: string
  onChange: (text: string) => void
  /** The "Search descriptions" switch; `null` — no tracker of the project searches them. */
  descriptions: { on: boolean; set: (on: boolean) => void } | null
}

/** The backlog's search: a magnifier, the field, a cross that clears it and the switch of the descriptions. */
function SearchField({ value, onChange, descriptions }: SearchFieldProps) {
  const field = useRef<HTMLInputElement>(null)
  return (
    <div className={descriptions === null ? 'backlog__search' : 'backlog__search backlog__search--describes'}>
      <SearchIcon />
      <input
        ref={field}
        type="text"
        className="backlog__search-field"
        autoComplete="off"
        spellCheck={false}
        placeholder={t.project.backlogSearchPlaceholder}
        aria-label={t.project.backlogSearch}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value !== '' && (
        <Tipped tip={t.project.backlogSearchClear} inline className="backlog__search-clear">
          <button
            type="button"
            aria-label={t.project.backlogSearchClear}
            onClick={() => {
              onChange('')
              field.current?.focus()
            }}
          >
            <CloseIcon />
          </button>
        </Tipped>
      )}
      {descriptions !== null && (
        <Tipped tip={t.search.descriptions} inline acts className="backlog__search-switch">
          <DescriptionsSwitch on={descriptions.on} onChange={descriptions.set} />
        </Tipped>
      )}
    </div>
  )
}
