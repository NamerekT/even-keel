import { useEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { TaskWork } from '../../../src/state.js'
import type { TaskCard as Card } from '../../../src/tracker/card.js'
import { isQuestionLabel } from '../../../src/tracker/model.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { Loader } from '../ui/Loader.js'
import { useLoader } from '../ui/loaderPhase.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { StatusPill, useCardMarkdown } from './CardText.js'
import { MoreMenu } from '../ui/MoreMenu.js'
import { taskProject } from '../state.js'
import { laneOfTask, lanesOf } from '../lanes.js'
import { recallCard, rememberCard } from './cardMemory.js'
import { removeRefusal } from './cardEdit.js'
import { AnswerCall, AskedJournal } from './CardAnswer.js'
import { CardError } from './CardError.js'
import { StatusPick, TitleEdit } from './CardFields.js'
import { CardFieldsPanel, type FieldsStep } from './CardFieldsPanel.js'
import { CardMoves, CardSide, hasMoves, LOUD } from './CardSide.js'
import { CardStrip } from './CardStrip.js'
import { AncestorPath, Subtasks } from './CardTree.js'
import { workLines } from '../ui/WorkChip.js'
import { Attachments } from './Attachments.js'
import type { RunSaver } from './runSaver.js'
import { RunNotSaved } from './TaskRunPick.js'
import { useCardEdit, type CardEditor } from './useCardEdit.js'
import { useCardStacked } from './useCardStacked.js'
import { useRunSaver } from './useRunSaver.js'
import { CardDescription } from './CardDescription.js'
import './card.css'
import './cardMain.css'
import './cardSide.css'
import './cardNarrow.css'
import { CloseIcon } from '../ui/icons.js'
import './cardEdit.css'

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
  /** To the chat where the task's session waits for an answer; `null` — none waits there (BTN-2431). */
  onChat: (() => void) | null
  /**
   * Counts the cards opened over a chat (BTN-2027): a change while this card is open brings it over the chat that was
   * opened above it, instead of leaving its new task hidden under the chat.
   */
  lift?: number
  onOpen: (task: string) => void
  onClose: () => void
  /** The panel of the fields, where the card is one column. */
  fields: FieldsStep
  /** An edit of the card landed: a view read apart from the state reads anew (BTN-1673). */
  onChanged?: () => void
}

export function TaskCard({ task, project, link, tracker, refused, work, live, onChat, lift = 0, onOpen, onClose, fields, onChanged }: Props) {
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
  const launch = useRunSaver(project, task, reread)
  const stacked = useCardStacked()
  const panel = useFieldsStep(fields, stacked)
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
        // React passes `cancel` up its own tree: a list or the panel over the card closes alone.
        if (event.target !== event.currentTarget) return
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
                  launch={launch}
                  onChat={onChat}
                  onOpen={onOpen}
                  onChanged={reread}
                  stacked={stacked}
                  fields={panel}
                />
              )}
            </>
          )}
        </div>
      </div>
      {stacked && (
        <CardFieldsPanel step={panel}>
          {reading ? (
            <Loader phase={phase === 'done' ? 'in' : phase} label={t.card.loading} fit="fill" />
          ) : (
            <>
              {error !== null && <p className="notice notice--error">{say(error)}</p>}
              {card === null && <p className="placeholder">{t.card.none}</p>}
              {card != null && (
                <CardSide card={card} project={project} editor={editable === null ? null : editor} launch={launch} files={false} onOpen={onOpen} onChanged={reread} />
              )}
            </>
          )}
        </CardFieldsPanel>
      )}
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

/**
 * The panel's step as the card may take it. A step the card did not make itself is taken back: one left by a reload,
 * after which Chrome on Android would close the panel and the card by one "back", and one of a window grown to two columns.
 */
function useFieldsStep(fields: FieldsStep, stacked: boolean): FieldsStep {
  const [left, setLeft] = useState(fields.open)
  useEffect(() => {
    if (!fields.open) setLeft(false)
  }, [fields.open])
  const stray = fields.open && (left || !stacked)
  const taken = useRef(false)
  useEffect(() => {
    if (stray && !taken.current) fields.hide()
    taken.current = stray
  }, [stray])
  return { ...fields, open: fields.open && !stray }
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
  launch: RunSaver
  onChat: (() => void) | null
  onOpen: (task: string) => void
  onChanged: () => void
  /** One column: the fields are in the panel, a strip under the title opens it. */
  stacked: boolean
  fields: FieldsStep
}

function CardBody({ card, project, editor, inWork, refused, work, live, launch, onChat, onOpen, onChanged, stacked, fields }: BodyProps) {
  const { state } = useLive()
  const markdown = useCardMarkdown(state, onOpen, card.attachments)
  // The question is answered from the card or in the chat (BTN-2431): its own band says so, its label needs none.
  const calls = card.answerable || onChat !== null
  const answer = useRef<HTMLTextAreaElement>(null)
  const toAnswer = () => {
    answer.current?.scrollIntoView({ block: 'center' })
    answer.current?.focus({ preventScroll: true })
  }
  const loud = card.labels.filter((label) => LOUD.has(label.role) && !(calls && isQuestionLabel(label.name)))
  // The answer puts the missing label on by itself.
  const requires = card.requires.length > 0 && !card.answerable
  // The description's editor is open: the strip gives its room to the text.
  const [describing, setDescribing] = useState(false)
  const editable = editor !== null && card.edit !== null ? { card: card as Card & { edit: NonNullable<Card['edit']> }, editor } : null

  return (
    <>
      {editable !== null && <AncestorPath ancestors={editable.card.edit.ancestors} onOpen={onOpen} />}
      {editable !== null ? <TitleEdit key={`title:${card.id}`} card={card} editor={editable.editor} /> : <h2 className="task-card__title">{card.title}</h2>}
      {stacked && (
        <>
          <CardStrip card={card} still={describing} onOpen={fields.show} />
          {editable === null && hasMoves(card, live) && (
            <div className="card-strip__after">
              <CardMoves card={card} refused={refused} live={live} onChanged={onChanged} />
            </div>
          )}
          {/* Under the open panel its own copy says it. */}
          {editable !== null && !fields.open && editable.editor.failure !== null && (
            <div className="card-strip__after">
              <CardError error={editable.editor.failure} />
            </div>
          )}
          {!fields.open && <RunNotSaved launch={launch} className="card-strip__unsaved" />}
        </>
      )}
      <div className="task-card__layout">
        <div className="task-card__main">
          {(calls || loud.length > 0 || requires || work !== null) && (
            <div className="task-card__callouts">
              {calls && <AnswerCall onChat={onChat} onField={toAnswer} />}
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
              {requires && (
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
              onEditing={setDescribing}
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
          {stacked && card.attachments.length > 0 && <Attachments key={`files:${card.id}`} task={card.id} items={card.attachments} editor={editable?.editor ?? null} under />}
          <Subtasks card={card} project={project} adding={editable} inWork={inWork} onOpen={onOpen} />
          <AskedJournal
            key={`journal:${card.id}`}
            card={card}
            project={project}
            inChat={onChat !== null}
            refused={refused}
            field={answer}
            onChanged={onChanged}
            editor={editable?.editor ?? null}
            {...markdown}
          />
        </div>
        {!stacked && (
          <aside className="task-card__side">
            {editable === null && <CardMoves card={card} refused={refused} live={live} onChanged={onChanged} />}
            <CardSide card={card} project={project} editor={editor} launch={launch} files onOpen={onOpen} onChanged={onChanged} />
          </aside>
        )}
      </div>
    </>
  )
}
