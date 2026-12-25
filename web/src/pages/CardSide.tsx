import type { ReactNode } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { CardLabel, TaskCard as Card } from '../../../src/tracker/card.js'
import type { MilestonePick as MilestonePickView } from '../../../src/tracker/model.js'
import { say, t } from '../i18n/index.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { ButtonWithTip } from '../ui/ButtonWithTip.js'
import { PriorityIcon } from '../ui/Priority.js'
import { Select } from '../ui/Select.js'
import { Attachments } from './Attachments.js'
import { CardError } from './CardError.js'
import { CardTimeFacts } from './CardEstimate.js'
import { ComponentField, DAY, LabelsField, MilestoneField, PriorityPick } from './CardFields.js'
import { RefLink, Relations } from './CardLinks.js'
import { ParentField } from './CardTree.js'
import { TaskRunPick } from './TaskRunPick.js'
import type { RunSaver } from './runSaver.js'
import type { CardEditor } from './useCardEdit.js'
import { useCardPick } from './useCardPick.js'

/** Labels whose meaning stops a session or keeps the task out of the chain get a callout above the description. */
export const LOUD = new Set<CardLabel['role']>(['question', 'excluded'])
/** How long a move's button waits for the card read anew before it is on again. */
export const MOVE_LANDING_MS = 15_000

interface SideProps {
  card: Card
  project: string
  /** Only for a task Even Keel keeps itself: the card is where it is edited. */
  editor: CardEditor | null
  /** The picks of "Launch" on their way. */
  launch: RunSaver
  /** The attachments stand here, beside the description; in a card of one column they are under it. */
  files: boolean
  onOpen: (task: string) => void
  onChanged: () => void
}

/** The fields of the task: the card's right column, or its panel where the card is one column (BTN-2253). */
export function CardSide({ card, project, editor, launch, files, onOpen, onChanged }: SideProps) {
  const roleText = (role: NonNullable<CardLabel['role']>) => t.card.roles[role]
  const quiet = card.labels.filter((label) => label.role !== null && !LOUD.has(label.role))
  const editable = editor !== null && card.edit !== null ? { card: card as Card & { edit: NonNullable<Card['edit']> }, editor } : null

  return (
    <>
      {editable !== null && <CardError error={editable.editor.failure} />}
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
        <TaskRunPick key={card.id} task={card.id} launch={launch} />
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
      {files && card.attachments.length > 0 && <Attachments task={card.id} items={card.attachments} editor={editable?.editor ?? null} />}
      <Relations card={card} editor={editable?.editor ?? null} onOpen={onOpen} />
    </>
  )
}

interface MovesProps {
  card: Card
  refused: Notice | null
  live: boolean
  onChanged: () => void
}

/** Whether `CardMoves` has a button to show. */
export const hasMoves = (card: Card, live: boolean) => card.ready || (card.unready && !live)

/** The task of another tracker into the chain and back; an edited card moves through its status pick, which takes these same actions. */
export function CardMoves({ card, refused, live, onChanged }: MovesProps) {
  const { send, sending, failure } = useCommand()
  // A move between the backlog and the chain shows once the card is read anew: its button stays off until then.
  const move = useLanding(`${card.ready}|${card.unready}`, MOVE_LANDING_MS)
  const moving = sending || move.on
  return (
    <>
      {card.ready && (
        <Action hint={t.card.readyHint} problem={refused === null ? null : t.chain.readyRefused(say(refused))}>
          <button
            type="button"
            // The card's one primary is the answer to its question while it waits for one (BTN-2431).
            className={`button${card.answerable ? '' : ' button--primary'}`}
            disabled={moving || refused !== null}
            aria-busy={move.on || undefined}
            onClick={() => void move.land(() => send('task/ready', { task: card.id })).then((ok) => ok && onChanged())}
          >
            {t.card.ready}
          </button>
        </Action>
      )}
      {card.unready && !live && (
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
      <CardError error={failure} />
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
