import { useId, useState, type ReactNode } from 'react'
import type { ChainRules } from '../../../src/chain/rules.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { CheckpointShares, ConfigView } from '../../../src/state.js'
import { formatTokens } from '../format.js'
import { sayAtField, t } from '../i18n/index.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { CheckIcon, InheritIcon, QuestionIcon, UndoIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { useTip, type TipAlign } from '../ui/useTip.js'
import type { Draft, Same, Value, Values } from './settingsDraft.js'
import { fieldOf } from './settingsField.js'

export const RULE_KEYS = ['active', 'terminal', 'requiredLabels', 'excludedLabels', 'requiredMilestones', 'excludedMilestones'] as const
export type RuleKey = (typeof RULE_KEYS)[number]
export type RuleTexts = Record<RuleKey, string>

export const linesOf = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
export const rulesText = (rules: ChainRules): RuleTexts => ({
  active: (rules.active ?? []).join('\n'),
  terminal: (rules.terminal ?? []).join('\n'),
  requiredLabels: rules.requiredLabels.join('\n'),
  excludedLabels: rules.excludedLabels.join('\n'),
  requiredMilestones: rules.requiredMilestones.join('\n'),
  excludedMilestones: rules.excludedMilestones.join('\n'),
})
/** An empty status list goes by the categories of the statuses, as the service stores it. */
export const rulesOf = (texts: Readonly<Record<RuleKey, Value>>): ChainRules => {
  const lines = (key: RuleKey) => linesOf(texts[key] as string)
  const statuses = (key: RuleKey) => (lines(key).length === 0 ? null : lines(key))
  return {
    active: statuses('active'),
    terminal: statuses('terminal'),
    requiredLabels: lines('requiredLabels'),
    excludedLabels: lines('excludedLabels'),
    requiredMilestones: lines('requiredMilestones'),
    excludedMilestones: lines('excludedMilestones'),
  }
}

/** A whole number from `min` on; `undefined` — not one. */
export const wholeOf = (text: string, min: number): number | undefined => {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) && value >= min ? value : undefined
}

/** The longest wait for CI: empty — as long as it takes; `undefined` — not a whole number of minutes. */
export const minutesOf = (text: string): number | null | undefined => (text.trim() === '' ? null : wholeOf(text, 0))

/** The draft keys of the checkpoint shares, also the keys of their labels in `t.shared`. */
export const SHARE_KEYS = ['shareFirst', 'shareLate', 'shareHard'] as const
/** A share of the context window, a whole percent; `undefined` — not one. The service judges the range and the order. */
export const shareOf = (text: string) => wholeOf(text, 1)
export const sharesText = (shares: CheckpointShares) => ({ shareFirst: String(shares.first), shareLate: String(shares.late), shareHard: String(shares.hard) })
export const sharesOf = (values: Values): CheckpointShares | undefined => {
  const [first, late, hard] = SHARE_KEYS.map((key) => shareOf(values[key] as string))
  return first === undefined || late === undefined || hard === undefined ? undefined : { first, late, hard }
}

/** The error of a field of this form: the failed save first, then the file's own error, if either points at the field. */
export function useFieldErrors(project: string | null, errors: (Notice | null)[], config: ConfigView): (field: string) => Notice | null {
  const keys = config.trackers.flatMap((tracker) => (tracker.projectKey === null ? [] : [tracker.projectKey.key]))
  const placed = errors.flatMap((error) => {
    const at = error === null ? null : fieldOf(error, keys)
    return at !== null && at.project === project ? [{ field: at.field, error: error! }] : []
  })
  return (field) => placed.find((each) => each.field === field)?.error ?? null
}

/** The errors no field of this form shows. */
export function unplaced(project: string | null, error: Notice | null, config: ConfigView): Notice | null {
  if (error === null) return null
  const keys = config.trackers.flatMap((tracker) => (tracker.projectKey === null ? [] : [tracker.projectKey.key]))
  const at = fieldOf(error, keys)
  return at !== null && at.project === project ? null : error
}

/**
 * A question mark after a setting's name: pressed, it tells what the setting does; pressed again, Escape or a press elsewhere closes it.
 * Pointing and focus open nothing — focus would open it just before the click of the same press closed it.
 * Out of the Tab order: Tab goes from field to field in a form, not through every question mark.
 * `lines` keeps the text's line breaks: a tool's output, not a sentence.
 */
export function HelpTip({ text, align, lines = false }: { text: string; align?: TipAlign; lines?: boolean }) {
  const { shown, anchor, tip, toggle, close } = useTip<HTMLButtonElement, HTMLSpanElement>(true, align)
  const id = useId()
  return (
    <button
      ref={anchor}
      type="button"
      className="help"
      tabIndex={-1}
      aria-label={t.settings.help}
      aria-describedby={id}
      aria-expanded={shown}
      onClick={toggle}
      onKeyDown={(event) => event.key === 'Escape' && close()}
    >
      <QuestionIcon />
      <span id={id} hidden>
        {text}
      </span>
      {shown && (
        <span ref={tip} popover="manual" className={lines ? 'help__tip help__tip--lines' : 'help__tip'} role="tooltip">
          {text}
        </span>
      )}
    </button>
  )
}

/** Whether a project's field holds the shared value or its own, and how the own one goes back to the shared. */
export interface Inheritance {
  own: boolean
  /** The shared value as the field shows it. */
  shared: string
  /** What the reset says where the level above is not the shared settings, such as a task's project. */
  back?: string
  onReset: () => void
  disabled?: boolean
}

/**
 * The one mark of inheritance (BTN-337): a chip "shared" while the field shows the shared value, "own" once the
 * project has its own, a press putting the shared one back. An edit of the field is what makes it own. Not the
 * "was … ↺" of an unsaved change: that one undoes the draft, this one changes it.
 */
export function Inherit({ own, shared, back = t.settings.toShared(shared), onReset, disabled = false }: Inheritance) {
  return own ? (
    <button
      type="button"
      className="inherit inherit--own"
      title={back}
      aria-label={back}
      disabled={disabled}
      onClick={onReset}
    >
      <InheritIcon />
      {t.settings.ownChip}
    </button>
  ) : (
    <span className="inherit" title={t.settings.sharedTip}>
      {t.settings.sharedChip}
    </span>
  )
}

/** The inherited chip of a field with more than one level above it (BTN-2106): the level the value comes from. */
export function LevelChip({ text, tip }: { text: string; tip: string }) {
  return (
    <span className="inherit" title={tip}>
      {text}
    </span>
  )
}

/**
 * A setting's name and its help. `htmlFor` ties the name to its control; `soon` — a badge for a field that is fixed for
 * now: the version that will let it change; `mark` — the field's `Marks.note`.
 */
/** `count` — how many values a list holds, a grey badge after its name; none for an empty one. */
export function FieldHead({ label, hint, count = 0, htmlFor, soon, inherit, mark }: { label: string; hint?: string; count?: number; htmlFor?: string; soon?: string; inherit?: Inheritance; mark?: ReactNode }) {
  return (
    <span className="settings__head-row">
      {htmlFor === undefined ? (
        <span className="settings__label">{label}</span>
      ) : (
        <label className="settings__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {hint !== undefined && <HelpTip text={hint} />}
      {count > 0 && <span className="count-badge">{count}</span>}
      {soon !== undefined && <span className="settings__soon">{soon}</span>}
      {inherit !== undefined && <Inherit {...inherit} />}
      {mark}
    </span>
  )
}

/**
 * A short setting on one line: its name at the left, its control at the right edge, one width for every control;
 * `mark` goes into the name's line, `error` into a strip under the control, `children` under both.
 */
export function Row({
  className,
  label,
  hint,
  htmlFor,
  inherit,
  mark,
  control,
  error,
  children,
}: {
  className: string
  label: string
  hint?: string
  htmlFor?: string
  inherit?: Inheritance
  mark?: ReactNode
  control: ReactNode
  /** A field's error; a control with none (a switch) leaves it out. */
  error?: Notice | null
  children?: ReactNode
}) {
  return (
    <div className={`${className} settings__line`}>
      <div className="settings__line-main">
        <FieldHead label={label} hint={hint} htmlFor={htmlFor} inherit={inherit} mark={mark} />
        <div className="settings__control">{error === undefined ? control : <ErrorStrip error={error}>{control}</ErrorStrip>}</div>
      </div>
      {children}
    </div>
  )
}

/**
 * How wide a stacked field's control is, by what it holds: a line of text fills the column, a number or a pick is as
 * wide as its value, `fit` — as wide as the control itself (a button, a segmented choice, a value set elsewhere).
 */
export type FieldWidth = 'full' | 'number' | 'tokens' | 'select' | 'fit'

/**
 * A setting of the one-column form (BTN-1717, the standard since BTN-1727, docs/design.md "Settings form"): its name,
 * and its control under it at the column's left edge, as wide as `width` says; `error` goes into a strip under the
 * control, `children` under it all. Only a switch keeps its name's line (`SwitchField`).
 */
export function Field({
  className,
  label,
  hint,
  htmlFor,
  inherit,
  mark,
  width = 'full',
  control,
  error,
  children,
}: {
  className: string
  label: string
  hint?: string
  htmlFor?: string
  inherit?: Inheritance
  mark?: ReactNode
  width?: FieldWidth
  control: ReactNode
  error?: Notice | null
  children?: ReactNode
}) {
  return (
    <div className={`${className} settings__stack`}>
      <FieldHead label={label} hint={hint} htmlFor={htmlFor} inherit={inherit} mark={mark} />
      <div className={`settings__stack-control settings__stack-control--${width}`}>{error === undefined ? control : <ErrorStrip error={error} wide>{control}</ErrorStrip>}</div>
      {children}
    </div>
  )
}

/**
 * On or off: a switch, never a pick of two. `mixed` — it covers several things, some on: a press turns them all on.
 * `busy` — its value is on its way (`useOptimistic`): the switch stays pressable, a new press folds into the command.
 */
export function Switch({
  id,
  checked,
  disabled = false,
  busy = false,
  label,
  onChange,
}: {
  id?: string
  checked: boolean | 'mixed'
  disabled?: boolean
  busy?: boolean
  label?: string
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => onChange(checked !== true)}
    >
      <span className="switch__knob" />
    </button>
  )
}

/** An on/off setting as a row with a switch at the column's right edge: the one setting whose control keeps its name's line. */
export function SwitchField({
  className,
  label,
  hint,
  checked,
  disabled = false,
  busy = false,
  inherit,
  mark,
  onChange,
  children,
}: {
  className: string
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  busy?: boolean
  inherit?: Inheritance
  mark?: ReactNode
  onChange: (checked: boolean) => void
  children?: ReactNode
}) {
  const id = useId()
  return (
    <Row className={className} label={label} hint={hint} htmlFor={id} inherit={inherit} mark={mark} control={<Switch id={id} checked={checked} disabled={disabled} busy={busy} onChange={onChange} />}>
      {children}
    </Row>
  )
}

/** The id of a field's control, for its name to point at. */
export const fieldId = (key: string) => `setting-${key.replace(/\W/g, '-')}`

/** The error of a setting that is more than one field (a switch, a table, a group): a line under the whole of it. */
export function FieldNote({ error }: { error: Notice | null }) {
  return error === null ? null : (
    <span className="settings__error" role="alert">
      {sayAtField(error)}
    </span>
  )
}

/** A field with its error in a strip under it, folded while there is none. */
export function ErrorStrip({ error, wide = false, children }: { error: Notice | null; wide?: boolean; children: ReactNode }) {
  return (
    <FieldStrip line={error === null ? null : { tone: 'error', text: sayAtField(error) }} fold wide={wide}>
      {children}
    </FieldStrip>
  )
}

/** A share of the checkpoint thresholds with the threshold in force under it where the compaction brings the share down (`checkpointCuts`). */
export function ShareStrip({ cut, children }: { cut: number | null; children: ReactNode }) {
  return (
    <FieldStrip line={cut === null ? null : { tone: 'plain', text: t.shared.shareInForce(formatTokens(cut)) }} fold>
      {children}
    </FieldStrip>
  )
}

/**
 * A card of related fields with its title; `mark` — before the title (a wizard step's dot); `aside` — at the title's
 * right; `danger` — what cannot be undone, framed red.
 */
export function Section({
  title,
  hint,
  mark,
  aside,
  danger = false,
  className,
  children,
}: {
  title: string
  hint?: string
  mark?: ReactNode
  aside?: ReactNode
  danger?: boolean
  className?: string
  children?: ReactNode
}) {
  const id = useId()
  return (
    <section className={['settings__section', danger && 'settings__section--danger', className].filter(Boolean).join(' ')} aria-labelledby={id}>
      <div className="settings__heading">
        {mark}
        <h3 id={id} className="settings__heading-title">
          {title}
        </h3>
        {hint !== undefined && <HelpTip text={hint} />}
        {aside !== undefined && <span className="settings__heading-aside">{aside}</span>}
      </div>
      {children}
    </section>
  )
}

/** Values compare as the service stores them: text trimmed, the fields of `lists` line by line, picks in any order. */
export const sameBy =
  (lists: readonly string[]): Same =>
  (key, a, b) => {
    const canon = (value: Value) => (typeof value === 'string' ? (lists.includes(key) ? linesOf(value) : value.trim()) : Array.isArray(value) ? [...value].sort() : value)
    return JSON.stringify(canon(a)) === JSON.stringify(canon(b))
  }

/** A value in one short line, for the marks under a changed field. */
export function shown(value: Value): string {
  if (typeof value === 'boolean') return value ? t.settings.on : t.settings.off
  const parts = typeof value === 'string' ? linesOf(value) : [...value]
  return parts.length === 0 ? t.settings.empty : parts.join(', ')
}

export interface Marks {
  /** The class of a field's box, with a stripe when a value of `keys` is changed. */
  box(keys: string | readonly string[], name?: string): string
  /**
   * In a changed field's head, after its name: a button putting it back, its tip saying what it was and what the file
   * holds now if that changed too. Nothing is added under the field, so a change moves nothing on the page.
   * Several `keys` are one field (an `own*` flag and its values): one button puts them all back, the tip tells of the
   * first one changed.
   */
  note(keys: string | readonly string[], show?: (value: Value, key: string) => string): ReactNode
}

export function marksOf(draft: Draft, saved: Values, same: Same, revert: (keys: string[]) => void): Marks {
  const changed = (key: string) => draft.adding?.[key] !== undefined || !same(key, draft.edit[key]!, draft.base[key]!)
  return {
    box: (keys, name = 'settings__field') => ([keys].flat().some(changed) ? `${name} settings__field--changed` : name),
    note: (keys, show = shown) => {
      const all = [keys].flat()
      const key = all.find(changed)
      if (key === undefined) return null
      const was = show(draft.base[key]!, key)
      const now = same(key, saved[key]!, draft.base[key]!) ? null : show(saved[key]!, key)
      const tip = (
        <>
          <span className="settings__was">
            {t.settings.was} <span className="settings__value">{was}</span>
          </span>
          {now !== null && (
            <span className="settings__now">
              {t.settings.inFile} <span className="settings__value">{now}</span>
            </span>
          )}
        </>
      )
      return (
        <Tipped tip={tip} inline align="start" className="settings__mark">
          <button type="button" className="settings__undo" aria-label={`${t.settings.revertField}: ${t.settings.was} ${was}`} onClick={() => revert(all)}>
            <UndoIcon />
          </button>
        </Tipped>
      )
    },
  }
}

export function UnsavedDot() {
  return <span className="settings-dot" role="img" aria-label={t.settings.unsaved} title={t.settings.unsaved} />
}

/** The groups of a settings form, switched like the tabs over the side column. */
export function GroupTabs<T extends string>({
  groups,
  open,
  dirty,
  onOpen,
  label = t.settings.groupsLabel,
}: {
  groups: readonly { id: T; title: ReactNode }[]
  open: T
  dirty: (id: T) => boolean
  onOpen: (id: T) => void
  label?: string
}) {
  const step = (by: number) => {
    const at = groups.findIndex((group) => group.id === open)
    const next = groups[(at + by + groups.length) % groups.length]!.id
    onOpen(next)
    document.getElementById(`settings-tab-${next}`)?.focus()
  }
  return (
    <div
      className="settings-tabs"
      role="tablist"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          step(event.key === 'ArrowRight' ? 1 : -1)
        }
      }}
    >
      {groups.map(({ id, title }) => (
        <button
          key={id}
          id={`settings-tab-${id}`}
          type="button"
          role="tab"
          className="settings-tab"
          aria-selected={id === open}
          tabIndex={id === open ? 0 : -1}
          onClick={() => onOpen(id)}
        >
          {title}
          {dirty(id) && <UnsavedDot />}
        </button>
      ))}
    </div>
  )
}

/** How long a settings save waits for the state with the saved values before `SaveBar` says they are late. */
export const SAVE_LANDING_MS = 15_000

/**
 * Stuck to the bottom of the form while the open group has changes: put it back, or save it. Hidden, it still holds
 * its place, so its showing up neither moves the form nor covers its last field. A save stays `saving` from the press
 * until the state brings the saved values (`useLanding`), and `late` says so when they do not come in time. Fading out
 * it keeps its last words: a save just landed must not say "unsaved" on its way.
 */
export function SaveBar({ shown, canSave, saving = false, late = false, onRevert }: { shown: boolean; canSave: boolean; saving?: boolean; late?: boolean; onRevert: () => void }) {
  const text = saving ? t.settings.saving : late ? t.settings.savedLate : t.settings.unsavedGroup
  const [last, setLast] = useState(text)
  if (shown && last !== text) setLast(text)
  return (
    <div className={shown ? 'settings__bar' : 'settings__bar settings__bar--idle'} aria-hidden={!shown}>
      <span className="settings__bar-text" role={late ? 'alert' : undefined}>
        {shown ? text : last}
      </span>
      <button type="button" className="settings__icon" title={t.settings.revert} aria-label={t.settings.revert} disabled={saving} onClick={onRevert}>
        <UndoIcon />
      </button>
      <button type="submit" className="settings__icon settings__icon--save" title={t.settings.save} aria-label={t.settings.save} disabled={saving || !canSave} aria-busy={saving || undefined}>
        <CheckIcon />
      </button>
    </div>
  )
}
