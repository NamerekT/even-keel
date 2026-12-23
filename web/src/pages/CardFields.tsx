import { useEffect, useRef, useState } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { TaskCard as Card, SubtaskRef } from '../../../src/tracker/card.js'
import { PRIORITIES, type TaskPriority, type TaskStatus } from '../../../src/tracker/model.js'
import { localized, say, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { PriorityIcon } from '../ui/Priority.js'
import { Select } from '../ui/Select.js'
import { SuggestField } from '../ui/SuggestField.js'
import { carriedSubtasks, foreignMilestone, labelOffers, statusRoute } from './cardEdit.js'
import { dropDraft, leftoverOf, readDraft } from './cardDrafts.js'
import { Remove } from './CardLinks.js'
import { LabelEditor, meaningOf } from './LabelDialogs.js'
import { StatusDot } from './StatusDot.js'
import type { CardEditor, EditOptions } from './useCardEdit.js'
import { useCardPick } from './useCardPick.js'
import { useFocusBack, useNewcomers, usePendingRows } from './useCardRows.js'
import { useHeld } from './useHeld.js'
import { usePlaceEdit } from './usePlaceEdit.js'

export const DAY = localized((language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }))

type Editable = Card & { edit: NonNullable<Card['edit']> }

/**
 * The title edited in place: Enter, leaving the field, the card or the tab saves it; only Escape drops the draft; an
 * empty one is not saved. Every save is one of the browser's drafts until it lands: the next open sends one left over.
 * What was sent stands in the field until the card is read anew; only a refusal brings the old title back (BTN-1111).
 */
export function TitleEdit({ card, editor }: { card: Card; editor: CardEditor }) {
  const held = useHeld(card.title)
  const send = async (from: string, to: string, options: EditOptions) => {
    held.hold(to)
    const outcome = await editor.edit('title', from, to, { ...options, kept: true, task: card.id })
    if (outcome !== 'landed') held.release()
    return outcome
  }
  // A conflict keeps the draft in its own dialog; any other refusal is the card's band.
  const { draft, show, input } = usePlaceEdit(
    async (to) => {
      if (to !== '' && to !== held.shown) await send(held.shown, to, { keepalive: true })
    },
    () => dropDraft(editor.project, card.id, 'title'),
  )
  // The leftover is sent once per mount: React's strict mode runs a mount effect twice.
  const resent = useRef(false)
  useEffect(() => {
    if (resent.current) return
    resent.current = true
    const left = leftoverOf(readDraft(editor.project, card.id, 'title'), card.title)
    if (left === null) return dropDraft(editor.project, card.id, 'title')
    void send(left.from, left.to, {}).then((outcome) => outcome === 'refused' && show(left.to))
  }, [])

  const { button, keep } = useFocusBack<HTMLButtonElement>(draft !== null)
  const saving = editor.saving('title')

  if (draft === null) {
    return (
      <h2 className="task-card__title">
        <button ref={button} type="button" className="task-card__title-edit" title={t.card.edit.titleHint} aria-busy={saving || undefined} onClick={() => show(held.shown)}>
          {held.shown}
        </button>
      </h2>
    )
  }
  // A field of several lines, as tall as the title it replaces: a one-line one cut a long title and moved the card.
  return (
    <h2 className="task-card__title">
      <span className="task-card__title-field" data-text={draft}>
        <textarea
          ref={caretToEnd}
          className="task-card__title-input"
          rows={1}
          autoComplete="off"
          aria-label={t.card.edit.title}
          value={draft}
          autoFocus
          readOnly={saving}
          aria-busy={saving || undefined}
          onChange={(event) => show(event.target.value.replace(/\s*\n\s*/g, ' '))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && saving) return event.preventDefault()
            if (event.key === 'Enter' || event.key === 'Escape') keep()
            input.onKeyDown(event)
          }}
          onBlur={input.onBlur}
        />
      </span>
    </h2>
  )
}

const caretToEnd = (field: HTMLTextAreaElement | null) => field?.setSelectionRange(field.value.length, field.value.length)

interface StatusProps {
  card: Editable
  editor: CardEditor
  /** Why "Into the chain" would stop the chain. */
  refused: Notice | null
  live: boolean
}

/** The fixed statuses; a move the chain has an action for goes through that action, so the card adds no path of its own. */
/** The status changes at the pick (`useCardPick`): the card's read after the tracker took it confirms it. */
export function StatusPick({ card, editor, refused, live }: StatusProps) {
  const statusOf = (name: string) => card.edit.statuses.find((status) => status.name === name)
  const pick = useCardPick(card.status.name, async (fromName, toName) => {
    const from = statusOf(fromName) ?? card.status
    const to = statusOf(toName)
    if (to === undefined) return false
    const route = statusRoute(from, to)
    if (route === 'edit') return (await editor.edit('status', from.name, to.name)) === 'landed'
    return editor.call('command', route === 'ready' ? 'task/ready' : 'task/unready', { task: card.id })
  })
  const shown = statusOf(pick.shown) ?? card.status
  const why = (to: TaskStatus): string | undefined => {
    const route = statusRoute(shown, to)
    if (route === 'unready' && live) return t.card.edit.liveBacklog
    if (route === 'ready' && refused !== null) return t.chain.readyRefused(say(refused))
    return undefined
  }
  return (
    <Select
      className={`task-card__status-pick task-card__status--${shown.category}`}
      label={t.card.edit.status}
      value={shown.name}
      busy={pick.busy}
      options={card.edit.statuses.map((status) => ({ value: status.name, label: status.name, icon: <StatusDot status={status} />, unavailable: why(status) }))}
      onChange={(name) => name !== shown.name && statusOf(name) !== undefined && pick.set(name)}
    />
  )
}

export function PriorityPick({ card, editor }: { card: Card; editor: CardEditor }) {
  const pick = useCardPick<TaskPriority>(card.priority, async (from, to) => (await editor.edit('priority', from, to)) === 'landed')
  return (
    <Select
      className="task-card__field task-card__field--quiet"
      label={t.card.priority}
      value={pick.shown}
      busy={pick.busy}
      options={PRIORITIES.map((priority) => ({ value: priority, label: t.card.priorities[priority], icon: <PriorityIcon priority={priority} /> }))}
      onChange={(next) => next !== pick.shown && pick.set(next as TaskPriority)}
    />
  )
}

const same = (a: string | null, b: string | null) => (a ?? '').toLocaleLowerCase() === (b ?? '').toLocaleLowerCase()

/** A milestone of the project by its name, or a new one by the typed name; a parent's change may carry its open subtasks. */
export function MilestoneField({ card, editor }: { card: Editable; editor: CardEditor }) {
  const current = card.milestone?.label ?? null
  const [text, setText] = useState(current ?? '')
  const [carry, setCarry] = useState<{ to: string | null; children: SubtaskRef[] } | null>(null)
  useEffect(() => setText(current ?? ''), [current])
  const choices = card.milestones?.choices ?? []
  const typed = text.trim()
  const offers = choices.map((choice) => ({ value: choice.label, label: choice.targetDate ? t.card.due(DAY().format(choice.targetDate)) : undefined }))
  if (typed !== '' && !choices.some((choice) => same(choice.label, typed))) offers.push({ value: typed, label: t.card.edit.newMilestone })

  const commit = async (name: string) => {
    const to = name.trim() === '' ? null : name.trim()
    if (same(to, current)) return setText(current ?? '')
    setText(to ?? '')
    const children = carriedSubtasks(card.subtasks ?? [], to)
    if ((await editor.edit('milestone', current, to)) !== 'landed') return setText(current ?? '')
    if (children.length > 0) setCarry({ to, children })
  }
  const carryOn = async () => {
    const moving = carry!
    setCarry(null)
    for (const child of moving.children) {
      await editor.run('query', 'builtin/edit', { task: child.id, field: 'milestone', from: child.milestone, to: moving.to })
    }
  }
  const chosen = choices.find((choice) => same(choice.label, current))
  const saving = editor.saving('milestone')

  return (
    <div className="task-card__milestone">
      <div className="task-card__field-row">
        <SuggestField
          className="task-card__field task-card__field--quiet"
          label={t.card.milestone}
          placeholder={t.card.noMilestone}
          value={text}
          options={offers}
          saving={saving}
          onChange={setText}
          onPick={(name) => void commit(name)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void commit(text)
          }}
        />
        {current !== null && <Remove label={t.card.edit.clearMilestone} disabled={saving} onPress={() => void commit('')} />}
      </div>
      {chosen?.targetDate ? <small>{t.card.due(DAY().format(chosen.targetDate))}</small> : null}
      {current !== null && foreignMilestone(card.edit.milestoneRules, current) && <p className="task-card__run-state task-card__run-state--warn">{t.card.edit.foreignMilestone}</p>}
      {carry !== null && (
        <ConfirmDialog
          title={t.card.edit.carryTitle}
          question={t.card.edit.carryQuestion(carry.children.length, carry.to)}
          confirm={t.card.edit.carry}
          cancel={t.card.edit.carryNo}
          busy={editor.busy}
          safe
          onConfirm={() => void whilePressed(carryOn)}
          onClose={() => setCarry(null)}
        />
      )}
    </div>
  )
}

/**
 * One of the project's components by its name (BTN-1288): typing narrows the list, a name the project has none of is
 * offered as a new component, made by the same edit; the cross takes the component off.
 */
export function ComponentField({ card, editor }: { card: Editable; editor: CardEditor }) {
  const current = card.component ?? null
  const [text, setText] = useState(current ?? '')
  useEffect(() => setText(current ?? ''), [current])
  const choices = card.edit.components
  const typed = text.trim()
  const known = (name: string) => choices.find((choice) => same(choice, name))
  const offers: { value: string; label?: string }[] = choices.map((choice) => ({ value: choice }))
  if (typed !== '' && known(typed) === undefined) offers.push({ value: typed, label: t.card.edit.newComponent })
  const saving = editor.saving('component')

  const commit = async (name: string) => {
    const typedName = name.trim()
    const to = typedName === '' ? null : (known(typedName) ?? typedName)
    if (same(to, current)) return setText(current ?? '')
    setText(to ?? '')
    const create = to !== null && known(to) === undefined
    if ((await editor.edit('component', current, to, create ? { create } : {})) !== 'landed') setText(current ?? '')
  }

  return (
    <div className="task-card__field-row">
      <SuggestField
        className="task-card__field task-card__field--quiet"
        label={t.card.component}
        placeholder={t.card.noComponent}
        value={text}
        options={offers}
        saving={saving}
        onChange={setText}
        onPick={(name) => void commit(name)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void commit(text)
        }}
      />
      {current !== null && <Remove label={t.card.edit.clearComponent} disabled={saving} onPress={() => void commit('')} />}
    </div>
  )
}

/** A label keeps its chip when the tracker answers it in another case. */
const labelKey = (name: string) => name.toLocaleLowerCase()

interface LabelsProps {
  card: Editable
  editor: CardEditor
  roleText: (role: NonNullable<Card['labels'][number]['role']>) => string
}

/**
 * Labels are added and taken off one by one, never the list replaced: a label someone else added stays. A name the
 * project has no label of asks for its meaning first (BTN-2279).
 */
export function LabelsField({ card, editor, roleText }: LabelsProps) {
  const [text, setText] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const held = card.labels.map((label) => label.name)
  const offers = labelOffers(card.edit.labels, held, text).map((offer) => {
    if (offer.create) return { value: offer.name, label: t.card.edit.newLabel }
    const meaning = meaningOf(offer) || undefined
    return { value: offer.name, note: meaning, keywords: meaning }
  })
  const rows = usePendingRows(card.labels)
  const chips: Card['labels'] = [...card.labels, ...rows.adding.filter((name) => !held.some((each) => same(each, name))).map((name) => ({ name, role: null }))]
  const isNew = useNewcomers(card.id, held.map(labelKey))
  const write = (change: { add: string[] } | { remove: string[] }) => () => editor.call('query', 'builtin/labels', { task: card.id, ...change })
  const add = async (name: string) => {
    const label = name.trim()
    if (label === '' || chips.some((each) => same(each.name, label))) return
    if (!card.edit.labels.some((each) => same(each.name, label))) return setAsked(label)
    setText('')
    // Refused: the name is back in the field, unless another is being typed there by now.
    if (!(await rows.mark(label, 'add', write({ add: [label] })))) setText((now) => (now === '' ? label : now))
  }

  return (
    <div className="task-card__labels">
      {chips.length > 0 && (
        <ul className={chips.every((each) => isNew(labelKey(each.name))) ? 'task-card__chips task-card__chips--new' : 'task-card__chips'}>
          {chips.map((label) => {
            const coming = rows.adding.includes(label.name)
            const busy = coming || rows.leaving(label.name)
            return (
              <li
                key={labelKey(label.name)}
                className={`${label.role === null ? 'tag' : `chip task-card__chip--${label.role}`} task-card__chip-edit${isNew(labelKey(label.name)) ? ' task-card__chip-edit--new' : ''}`}
                title={label.role === null ? undefined : roleText(label.role)}
                aria-busy={busy || undefined}
              >
                {label.name}
                <Remove
                  label={t.card.edit.removeLabel(label.name)}
                  disabled={busy}
                  onPress={() => void rows.mark(label.name, 'remove', write({ remove: [label.name] }))}
                />
              </li>
            )
          })}
        </ul>
      )}
      <SuggestField
        className="task-card__field"
        label={t.card.edit.addLabel}
        placeholder={t.card.edit.addLabel}
        value={text}
        options={offers}
        onChange={setText}
        onPick={(name) => void add(name)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          // The window of a new label takes the focus at once: this same Enter would press its button.
          event.preventDefault()
          void add(text)
        }}
      />
      {asked !== null && (
        <LabelEditor
          project={editor.project}
          row={null}
          name={asked}
          task={card.id}
          onDone={() => {
            setAsked(null)
            setText('')
            editor.reload()
          }}
          onClose={() => setAsked(null)}
        />
      )}
    </div>
  )
}
