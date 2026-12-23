import { useEffect, useRef, useState, type ReactNode } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { TaskWork } from '../../../src/state.js'
import type { CardLabel, TaskCard as Card } from '../../../src/tracker/card.js'
import type { MilestonePick as MilestonePickView } from '../../../src/tracker/model.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { ButtonWithTip } from '../ui/ButtonWithTip.js'
import { CardTimeFacts } from './CardEstimate.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { Loader } from '../ui/Loader.js'
import { useLoader } from '../ui/loaderPhase.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { StatusPill, useCardMarkdown } from './CardText.js'
import { MoreMenu } from '../ui/MoreMenu.js'
import { PriorityIcon } from '../ui/Priority.js'
import { Select } from '../ui/Select.js'
import { taskProject } from '../state.js'
import { laneOfTask, lanesOf } from '../lanes.js'
import { recallCard, rememberCard } from './cardMemory.js'
import { removeRefusal } from './cardEdit.js'
import { CardError } from './CardError.js'
import { ComponentField, DAY, LabelsField, MilestoneField, PriorityPick, StatusPick, TitleEdit } from './CardFields.js'
import { RefLink, Relations } from './CardLinks.js'
import { AncestorPath, ParentField, Subtasks } from './CardTree.js'
import { TaskRunPick } from './TaskRunPick.js'
import { workLines } from '../ui/WorkChip.js'
import { Attachments } from './Attachments.js'
import { useCardEdit, type CardEditor } from './useCardEdit.js'
import { useCardPick } from './useCardPick.js'
import { CardJournal } from './CardJournal.js'
import { CardDescription } from './CardDescription.js'
import './card.css'
import './cardMain.css'
import './cardSide.css'
import './cardNarrow.css'
import { CloseIcon } from '../ui/icons.js'
import './cardEdit.css'

/** Labels whose meaning stops a session or keeps the task out of the chain get a callout above the description. */
const LOUD = new Set<CardLabel['role']>(['question', 'excluded'])
/** How long a move's button waits for the card read anew before it is on again. */
const MOVE_LANDING_MS = 15_000

interface Props {
  task: string
  /** The task's project GUID: the remembered card is keyed by it, since project keys are not unique. */
  project: string
  link: string | null
  tracker: string | null
  /** Why the task cannot be moved to Todo: the chain would lose its order. */
  refused: Notice | null
  /** Work in the task's folder that main does not hold (BTN-298). */
  work: TaskWork | null
  /** A session of the task is live: no "To the backlog" (invariant 1). */
  live: boolean
  /**
   * Counts the cards opened over a chat (BTN-2027): a change while this card is open brings it over the chat that was
   * opened above it, instead of leaving its new task hidden under the chat.
   */
  lift?: number
  onOpen: (task: string) => void
  onClose: () => void
  /** An edit of the card landed: a view read apart from the state reads anew (BTN-1673). */
  onChanged?: () => void
}

export function TaskCard({ task, project, link, tracker, refused, work, live, lift = 0, onOpen, onClose, onChanged }: Props) {
  const { card: load, state } = useLive()
  const [card, setCard] = useState<Card | null | undefined>(() => recallCard(project, task))
  const [error, setError] = useState<Notice | null>(null)
  const [round, setRound] = useState(0)
  const [removing, setRemoving] = useState(false)
  // Nothing typed is lost with the card (BTN-1027): its fields save or keep their drafts as they unmount.
  const close = onClose
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const backdrop = useBackdropClose(dialog, close)
  const reread = () => {
    setRound((n) => n + 1)
    onChanged?.()
  }
  const editor = useCardEdit(project, task, reread)
  const editable = card?.edit != null ? (card as Card & { edit: NonNullable<Card['edit']> }) : null
  const current = state !== null && laneOfTask(lanesOf(state.chain, project), task) !== undefined
  // The card reads at its full height, so a long task does not move after it; a short one glides down to its content.
  // `busy` counts at once: the loader's phase turns a render later, and the empty body between would be painted.
  const busy = card === undefined && error === null
  const phase = useLoader(busy)
  const reading = busy || phase !== 'done'
  useHeightGlide(frame, reading ? null : (card?.id ?? task))

  // A card Even Keel keeps is read anew when the poll brings its task changed: fields without a draft follow it.
  const row = JSON.stringify(state?.tasks.filter((each) => each.project === project && (each.id === task || each.parent === task)) ?? null)
  const seen = useRef(row)
  useEffect(() => {
    if (seen.current === row) return
    seen.current = row
    if (editable !== null) reread()
  }, [row])

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    frame.current?.focus()
  }, [])

  // The key was pressed in a chat, so the chat is the top layer: shown again, the card goes to the top of it.
  const lifted = useRef(lift)
  useEffect(() => {
    if (lifted.current === lift) return
    lifted.current = lift
    const shown = dialog.current
    if (shown?.open !== true) return
    shown.close()
    shown.showModal()
    frame.current?.focus()
  }, [lift])

  const shown = useRef({ project, task })
  useEffect(() => {
    if (shown.current.project === project && shown.current.task === task) return
    shown.current = { project, task }
    setCard(recallCard(project, task))
  }, [project, task])

  useEffect(() => {
    let live = true
    setError(null)
    load(task).then(
      (answer) => {
        // Opened by a name the task had in a tracker its project left (BTN-1294): the address takes its key now.
        if (answer !== null && answer.id !== task) {
          if (live) onOpen(answer.id)
          return
        }
        rememberCard(project, task, answer)
        if (live) setCard(answer)
      },
      (reason: unknown) => live && setError(noticeOf(reason)),
    )
    return () => {
      live = false
    }
  }, [project, task, round])

  return (
    <dialog
      ref={dialog}
      className="task-card"
      data-restorable
      aria-label={task}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      {...backdrop}
    >
      <div ref={frame} className={`task-card__frame${reading ? ' task-card__frame--reading' : ''}`} tabIndex={-1}>
        <header className="task-card__head">
          <span className="task-card__key">{task}</span>
          {editable !== null ? (
            <StatusPick card={editable} editor={editor} refused={refused} live={live} />
          ) : (
            card != null && <StatusPill status={card.status} />
          )}
          <span className="task-card__spacer" />
          {editable !== null && (
            <MoreMenu
              label={t.card.edit.more}
              items={[{ label: t.card.edit.remove, danger: true, problem: maybeSay(removeRefusal(task, current, live)), pick: () => setRemoving(true) }]}
            />
          )}
          {link !== null && editable === null && (
            <a href={link} className="task-card__link" target="_blank" rel="noreferrer" aria-label={t.card.openIn(tracker)} title={t.card.openIn(tracker)}>
              <span className="task-card__link-text">{t.card.openIn(tracker)}</span> <span aria-hidden="true">↗</span>
            </a>
          )}
          <button type="button" className="task-card__close" aria-label={t.card.close} title={t.card.close} onClick={close}>
            <CloseIcon />
          </button>
        </header>
        <div className="task-card__body">
          {reading ? (
            <Loader phase={phase === 'done' ? 'in' : phase} label={t.card.loading} fit="fill" />
          ) : (
            <>
              {error !== null && <p className="notice notice--error">{say(error)}</p>}
              {card === null && <p className="placeholder task-card__empty">{t.card.none}</p>}
              {card != null && (
                <CardBody
                  card={card}
                  project={project}
                  editor={editable === null ? null : editor}
                  inWork={current || live}
                  refused={refused}
                  work={work}
                  live={live}
                  onOpen={onOpen}
                  onChanged={reread}
                />
              )}
            </>
          )}
        </div>
      </div>
      {editor.conflict !== null && <ConflictDialog editor={editor} conflict={editor.conflict} />}
      {removing && editable !== null && (
        <RemoveDialog
          card={editable}
          editor={editor}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false)
            onClose()
          }}
        />
      )}
    </dialog>
  )
}

const maybeSay = (notice: Notice | null) => (notice === null ? undefined : say(notice))

function shownValue(field: string, value: string | null): string {
  if (value === null || value === '') return t.card.edit.empty
  return field === 'priority' && value in t.card.priorities ? t.card.priorities[value as keyof typeof t.card.priorities] : value
}

/** Only a real conflict: the same field changed otherwise while the person edited it. */
function ConflictDialog({ editor, conflict }: { editor: CardEditor; conflict: NonNullable<CardEditor['conflict']> }) {
  return (
    <ConfirmDialog
      title={t.card.edit.conflictTitle}
      question={t.card.edit.conflictQuestion(t.card.edit.fields[conflict.field] ?? conflict.field, shownValue(conflict.field, conflict.theirs), shownValue(conflict.field, conflict.mine))}
      confirm={t.card.edit.keepMine}
      cancel={t.card.edit.takeNew}
      busy={editor.busy}
      safe
      onConfirm={conflict.keep}
      onClose={editor.settle}
    />
  )
}

/** Its subtasks are not deleted: they become top-level, and the question names them. */
function RemoveDialog({ card, editor, onClose, onRemoved }: { card: Card & { edit: NonNullable<Card['edit']> }; editor: CardEditor; onClose: () => void; onRemoved: () => void }) {
  const [failure, setFailure] = useState<Notice | null>(null)
  return (
    <ConfirmDialog
      title={t.card.edit.removeTitle(card.id)}
      question={t.card.edit.removeQuestion(t.common.taskKeys((card.subtasks ?? []).map((child) => child.id)))}
      confirm={t.card.edit.removeConfirm}
      cancel={t.card.edit.cancel}
      busy={editor.busy}
      failure={failure === null ? undefined : say(failure)}
      onConfirm={() =>
        void editor.run('query', 'builtin/delete', { task: card.id }).then((refused) => (refused === null ? onRemoved() : setFailure(refused)))
      }
      onClose={onClose}
    />
  )
}

interface BodyProps {
  card: Card
  project: string
  /** Only for a task Even Keel keeps itself: the card is where it is edited. */
  editor: CardEditor | null
  /** The chain's current task, or one a session of it is live on. */
  inWork: boolean
  refused: Notice | null
  work: TaskWork | null
  live: boolean
  onOpen: (task: string) => void
  onChanged: () => void
}

function CardBody({ card, project, editor, inWork, refused, work, live, onOpen, onChanged }: BodyProps) {
  const { send, sending, failure } = useCommand()
  // A move between the backlog and the chain shows once the card is read anew: its button stays off until then.
  const move = useLanding(`${card.ready}|${card.unready}`, MOVE_LANDING_MS)
  const moving = sending || move.on
  const { state } = useLive()
  const roleText = (role: NonNullable<Card['labels'][number]['role']>) => t.card.roles[role]
  const markdown = useCardMarkdown(state, onOpen, card.attachments)
  const loud = card.labels.filter((label) => LOUD.has(label.role))
  const quiet = card.labels.filter((label) => label.role !== null && !LOUD.has(label.role))
  const editable = editor !== null && card.edit !== null ? { card: card as Card & { edit: NonNullable<Card['edit']> }, editor } : null

  return (
    <>
      {editable !== null && <AncestorPath ancestors={editable.card.edit.ancestors} onOpen={onOpen} />}
      {editable !== null ? <TitleEdit key={`title:${card.id}`} card={card} editor={editable.editor} /> :<h2 className="task-card__title">{card.title}</h2>}
      <div className="task-card__layout">
        <div className="task-card__main">
          {(loud.length > 0 || card.requires.length > 0 || work !== null) && (
            <div className="task-card__callouts">
              {work !== null && (
                <div className="task-card__callout task-card__callout--work">
                  <strong>{t.card.work}</strong>
                  {workLines(work).map((line) => (
                    <span key={line} className="task-card__work-line">
                      {line}
                    </span>
                  ))}
                  <span className="task-card__work-fix">{t.chain.work.fix}</span>
                </div>
              )}
              {loud.map((label) => (
                <p key={label.name} className={`task-card__callout task-card__callout--${label.role}`}>
                  <strong>{label.name}</strong>
                  <span>{t.card.roles[label.role!]}</span>
                </p>
              ))}
              {card.requires.length > 0 && (
                <p className="task-card__callout task-card__callout--question">
                  <span>{t.card.requires(card.requires.join(', '))}</span>
                </p>
              )}
            </div>
          )}
          {editable !== null ? (
            <CardDescription
              key={`description:${card.id}`}
              task={card.id}
              text={card.description}
              editor={editable.editor}
              render={markdown.render}
            />
          ) : (
            <section className="task-card__section">
              <h3 className="task-card__heading">{t.card.description}</h3>
              {card.description.trim() === '' ? (
                <p className="placeholder">{t.card.noDescription}</p>
              ) : (
                markdown.render(card.description)
              )}
            </section>
          )}
          <Subtasks card={card} project={project} adding={editable} inWork={inWork} onOpen={onOpen} />
          <CardJournal
            key={`journal:${card.id}`}
            task={card.id}
            comments={card.comments}
            history={card.history}
            editor={editable?.editor ?? null}
            {...markdown}
          />
        </div>
        <aside className="task-card__side">
          {/* An edited card moves the task through its status pick, which takes these same actions. */}
          {card.ready && editable === null && (
            <Action hint={t.card.readyHint} problem={refused === null ? null : t.chain.readyRefused(say(refused))}>
              <button
                type="button"
                className="button button--primary"
                disabled={moving || refused !== null}
                aria-busy={move.on || undefined}
                onClick={() => void move.land(() => send('task/ready', { task: card.id })).then((ok) => ok && onChanged())}
              >
                {t.card.ready}
              </button>
            </Action>
          )}
          {card.unready && !live && editable === null && (
            <Action hint={t.card.unreadyHint} problem={null}>
              <button
                type="button"
                className="button"
                disabled={moving}
                aria-busy={move.on || undefined}
                onClick={() => void move.land(() => send('task/unready', { task: card.id })).then((ok) => ok && onChanged())}
              >
                {t.card.unready}
              </button>
            </Action>
          )}
          <CardError error={failure ?? editable?.editor.failure ?? null} />
          <CardTimeFacts card={card} editor={editable?.editor ?? null} />
          <dl className="task-card__block">
            <Prop name={t.card.priority}>
              {editable !== null ? (
                <PriorityPick card={card} editor={editable.editor} />
              ) : (
                <span className={`task-card__priority task-card__priority--${card.priority}`}>
                  <PriorityIcon priority={card.priority} />
                  {t.card.priorities[card.priority]}
                </span>
              )}
            </Prop>
            <Prop name={t.card.milestone}>
              {editable !== null ? (
                <MilestoneField card={editable.card} editor={editable.editor} />
              ) : card.milestones !== null ? (
                <MilestonePick task={card.id} pick={card.milestones} onChanged={onChanged} />
              ) : card.milestone === null ? (
                <span className="task-card__none">{t.card.noMilestone}</span>
              ) : (
                <span className="task-card__milestone">
                  {card.milestone.label}
                  {card.milestone.targetDate ? <small>{t.card.due(DAY().format(card.milestone.targetDate))}</small> : null}
                </span>
              )}
            </Prop>
            {editable !== null && (
              <Prop name={t.card.component}>
                <ComponentField card={editable.card} editor={editable.editor} />
              </Prop>
            )}
          </dl>
          <dl className="task-card__block">
            <TaskRunPick task={card.id} live={live} onChanged={onChanged} />
          </dl>
          {(editable !== null || card.parent !== null) && (
            <dl className="task-card__block task-card__block--parent">
              <Prop name={t.card.parent} wide>
                {editable !== null ? (
                  <ParentField card={editable.card} project={project} editor={editable.editor} onOpen={onOpen} />
                ) : (
                  <RefLink item={card.parent!} onOpen={onOpen} />
                )}
              </Prop>
            </dl>
          )}
          {(card.labels.length > 0 || editable !== null) && (
            <dl className="task-card__block">
              <Prop name={t.card.labels} wide>
                {editable !== null ? (
                  <LabelsField card={editable.card} editor={editable.editor} roleText={roleText} />
                ) : (
                  <ul className="task-card__chips">
                    {card.labels.map((label) => (
                      <li
                        key={label.name}
                        className={label.role === null ? 'tag' : `chip task-card__chip--${label.role}`}
                        title={label.role === null ? undefined : roleText(label.role)}
                      >
                        {label.name}
                      </li>
                    ))}
                  </ul>
                )}
                {quiet.length > 0 && (
                  <ul className="task-card__roles">
                    {quiet.map((label) => (
                      <li key={label.name}>
                        <strong>{label.name}</strong> — {roleText(label.role!)}
                      </li>
                    ))}
                  </ul>
                )}
              </Prop>
            </dl>
          )}
          {card.attachments.length > 0 && <Attachments task={card.id} items={card.attachments} editor={editable?.editor ?? null} />}
          <Relations card={card} editor={editable?.editor ?? null} onOpen={onOpen} />
        </aside>
      </div>
    </>
  )
}

/**
 * The milestone changes at once on a pick, with no confirmation (`useCardPick`); the card is read anew after the
 * tracker took it, and that read confirms the pick.
 */
function MilestonePick({ task, pick, onChanged }: { task: string; pick: MilestonePickView; onChanged: () => void }) {
  const { send, failure } = useCommand()
  const held = useCardPick(pick.current ?? '', async (_, next) => {
    const ok = await send('task/milestone', { task, milestone: next === '' ? null : next })
    if (ok) onChanged()
    return ok
  })
  const value = held.shown
  const chosen = pick.choices.find((choice) => choice.id === value)
  const options = [{ value: '', label: t.card.noMilestone }, ...pick.choices.map((choice) => ({ value: choice.id, label: choice.label }))]

  return (
    <div className="task-card__milestone">
      <Select
        className="task-card__milestone-pick"
        label={t.card.milestone}
        value={value}
        options={options}
        busy={held.busy}
        onChange={(next) => next !== value && held.set(next)}
      />
      {chosen?.targetDate ? <small>{t.card.due(DAY().format(chosen.targetDate))}</small> : null}
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </div>
  )
}

/** The card's move between the backlog and the chain; what it does is behind its "?", a reason it cannot under it. */
function Action({ hint, problem, children }: { hint: string; problem: string | null; children: ReactNode }) {
  return (
    <div className="task-card__ready">
      <ButtonWithTip action={children} label={t.card.actionHelp} tip={hint} />
      {problem !== null && <p className="task-card__problem">{problem}</p>}
    </div>
  )
}

function Prop({ name, children, wide = false }: { name: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`task-card__prop${wide ? ' task-card__prop--wide' : ''}`}>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
