import { useId, useState } from 'react'
import { sameName, type ChainRules } from '../../../src/chain/rules.js'
import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { PlusIcon, TrashIcon, UndoIcon } from '../ui/icons.js'
import { Select } from '../ui/Select.js'
import { SuggestField } from '../ui/SuggestField.js'
import { useVocabularyReading } from './useVocabularies.js'
import {
  labelRows,
  milestoneModeOf,
  settled,
  statusRows,
  withLabel,
  withMilestoneMode,
  withPlace,
  type KnownStatus,
  type LabelRow,
  type MilestoneMode,
  type RuleLevel,
  type RuleOrigin,
  type StatusPlace,
  type StatusRow,
} from './ruleRows.js'
import { FieldHead, FieldNote, HelpTip, Inherit, linesOf, Section, type Marks, type RuleKey } from './settingsParts.js'
import { withoutListed } from './settingsRows.js'
import { TagList } from './TagList.js'
import { tagsOf } from './tagRows.js'
import { useTableDraft } from './settingsTableDraft.js'
import './ruleForm.css'

const PLACES: readonly StatusPlace[] = ['in', 'out', 'closed']
const MODES: readonly MilestoneMode[] = ['all', 'only', 'except']

export interface RuleFormProps {
  /** The level the form sets: its own rows get a reset, the inherited ones are muted. */
  level: RuleLevel
  /** The rules in force at the level, as the draft has them. */
  rules: ChainRules
  /** What the level gets without its own keys: what a reset puts back. */
  inherited: ChainRules
  origins: Record<keyof ChainRules, RuleLevel>
  /** The profile the rows of `profile` origin come from. */
  profileName: string | null
  /** What "From" calls the level's own rows where that is not the project: a feed's (BTN-553). */
  ownName?: string
  statuses: readonly KnownStatus[]
  /** The labels offered as one adds a label. */
  labels: readonly string[]
  /** The keys one edit changes, together: a status that moves may leave one list for another. */
  onEdit: (changes: RuleChange[]) => void
  errorOf: (field: string) => Notice | null
  marks: Marks
  hint?: string
  /** Only the labels: the built-in tracker's statuses are fixed (BTN-1429). */
  labelsOnly?: boolean
}

/** `undefined` — the level leaves the key to the one above (a tracker profile). */
export type RuleChange = [RuleKey, string[] | null | undefined]

/** A list as the draft keeps it: a line a name, blank for none, for "by the categories" and for a key left unset. */
export const ruleText = (value: readonly string[] | null | undefined) => (value ?? []).join('\n')

/**
 * Where a row's value comes from; the reset only on a row the level changed. A list is the level's whole, so the rows it
 * holds as they were inherited are the level's too, but a reset there would put back what is already there.
 */
function OriginCell({ origin, level, changed, profileName, ownName, onReset, name }: { origin: RuleOrigin; level: RuleLevel; changed: boolean; profileName: string | null; ownName?: string; onReset: () => void; name: string }) {
  const text = origin === 'profile' ? t.settings.originProfile(profileName ?? '—') : origin === level && ownName !== undefined ? ownName : t.settings.origin[origin]
  return (
    <td className="rule-table__origin">
      <div className="rule-table__origin-line">
        <span className="rule-table__from">{text}</span>
        {origin === level && changed && (
          <button type="button" className="rule-table__reset" title={t.settings.ruleReset(name)} aria-label={t.settings.ruleReset(name)} onClick={onReset}>
            <UndoIcon />
          </button>
        )}
      </div>
    </td>
  )
}

/** The chain rules of one level: a status has one place, a label one rule (BTN-334). The milestones are `MilestoneFields`. */
export function RuleForm(props: RuleFormProps) {
  const { rules, inherited, onEdit, hint = t.settings.rulesHint } = props
  // Only the keys whose value changes: a key a level holds equal to the inherited one stays as it is.
  const put = (next: Partial<ChainRules>, explicit: Partial<ChainRules> = {}) => {
    const inherits = props.level === 'profile'
    const changes = (Object.keys(next) as RuleKey[]).flatMap((key): RuleChange[] => {
      const value = next[key] as string[] | null
      if (JSON.stringify(value) === JSON.stringify(rules[key])) return []
      return [[key, settled(value, inherited[key], (explicit[key] as string[] | undefined) ?? value ?? [], inherits)]]
    })
    if (changes.length > 0) onEdit(changes)
  }
  return (
    <Section title={t.settings.rules} hint={hint}>
      {props.labelsOnly !== true && <StatusTable {...props} put={put} />}
      <LabelTable {...props} put={put} />
    </Section>
  )
}

type Put = (next: Partial<ChainRules>, explicit?: Partial<ChainRules>) => void

function StatusTable({ rules, inherited, origins, level, profileName, ownName, statuses, marks, errorOf, put }: RuleFormProps & { put: Put }) {
  const id = useId()
  const rows = statusRows(statuses, rules, inherited, origins)
  const move = (row: StatusRow, place: StatusPlace) => put(withPlace(rows, row.name, place), withPlace(rows, row.name, place, true))
  return (
    <div className={marks.box(['active', 'terminal'])}>
      <FieldHead label={t.settings.ruleStatuses} hint={t.settings.ruleStatusesHint} mark={<>{marks.note('active')}{marks.note('terminal')}</>} />
      {rows.length === 0 ? (
        <p className="rule-table__empty">{t.settings.ruleNoStatuses}</p>
      ) : (
        <table className="rule-table" aria-label={t.settings.ruleStatuses}>
          <thead>
            <tr>
              <th scope="col">{t.settings.ruleStatus}</th>
              {PLACES.map((place) => (
                <th key={place} scope="col" className="rule-table__pick">
                  {t.settings.place[place]}
                </th>
              ))}
              <th scope="col">{t.settings.ruleFrom}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name} className={row.origin === level && row.place !== row.inherited ? undefined : 'rule-table__inherited'}>
                <th scope="row" className="rule-table__name">
                  {row.name}
                </th>
                {PLACES.map((place) => (
                  <td key={place} className="rule-table__pick">
                    <input
                      type="radio"
                      name={`${id}-${row.name}`}
                      aria-label={`${row.name}: ${t.settings.place[place]}`}
                      checked={row.place === place}
                      onChange={() => move(row, place)}
                    />
                  </td>
                ))}
                <OriginCell origin={row.origin} level={level} changed={row.place !== row.inherited} profileName={profileName} ownName={ownName} name={row.name} onReset={() => move(row, row.inherited)} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FieldNote error={errorOf('chain.active')} />
      <FieldNote error={errorOf('chain.terminal')} />
    </div>
  )
}

const ruleOf = (rules: Pick<ChainRules, 'requiredLabels' | 'excludedLabels'>, name: string): 'required' | 'excluded' | null =>
  rules.requiredLabels.some((each) => sameName(each, name)) ? 'required' : rules.excludedLabels.some((each) => sameName(each, name)) ? 'excluded' : null

function LabelTable({ rules, inherited, origins, level, profileName, ownName, labels, marks, errorOf, put }: RuleFormProps & { put: Put }) {
  const id = useId()
  const reading = useVocabularyReading()
  const [adding, setAdding] = useState('')
  const [rule, setRule] = useState<'required' | 'excluded'>('excluded')
  const rows = labelRows(rules, origins)
  const set = (name: string, to: 'required' | 'excluded' | null) => put(withLabel(rules, name, to))
  const canAdd = adding.trim() !== '' && !rows.some((row) => sameName(row.name, adding))
  const add = () => {
    if (!canAdd) return
    set(adding.trim(), rule)
    setAdding('')
  }
  const options = [
    { value: 'required', label: t.settings.labelRule.required },
    { value: 'excluded', label: t.settings.labelRule.excluded },
  ]
  const anyLabel = rules.requiredLabels.length === 0
  return (
    <div className={marks.box(['requiredLabels', 'excludedLabels'])}>
      <FieldHead label={t.settings.ruleLabels} hint={t.settings.ruleLabelsHint} mark={<>{marks.note('requiredLabels')}{marks.note('excludedLabels')}</>} />
      <table className="rule-table" aria-label={t.settings.ruleLabels}>
        <thead>
          <tr>
            <th scope="col">{t.settings.ruleLabel}</th>
            <th scope="col">{t.settings.ruleRule}</th>
            <th scope="col">{t.settings.ruleFrom}</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row: LabelRow) => (
            <tr key={`${row.rule}-${row.name}`} className={row.origin === level && row.rule !== ruleOf(inherited, row.name) ? undefined : 'rule-table__inherited'}>
              <th scope="row" className="rule-table__name">
                {row.name}
              </th>
              <td>
                {row.rule === 'required' || row.rule === 'excluded' ? (
                  <Select className="rows__input rule-table__select" label={`${row.name}: ${t.settings.ruleRule}`} value={row.rule} options={options} onChange={(value) => set(row.name, value as 'required' | 'excluded')} />
                ) : (
                  <span className="rule-table__fixed">{t.settings.labelRule[row.rule]}</span>
                )}
              </td>
              <OriginCell origin={row.origin} level={level} changed={row.rule !== ruleOf(inherited, row.name)} profileName={profileName} ownName={ownName} name={row.name} onReset={() => set(row.name, ruleOf(inherited, row.name))} />
              <td className="rows__action">
                {row.origin !== 'builtin' && (
                  <button type="button" className="rows__button" title={t.settings.remove(row.name)} aria-label={t.settings.remove(row.name)} onClick={() => set(row.name, null)}>
                    <TrashIcon />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="rows__new">
            <td>
              <SuggestField
                className="rows__input"
                label={t.settings.labelAdd}
                value={adding}
                options={labels.filter((name) => !rows.some((row) => sameName(row.name, name)))}
                loading={reading}
                placeholder={t.settings.labelAdd}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  // Enter would submit the form, and with it the save.
                  event.preventDefault()
                  add()
                }}
                onChange={setAdding}
              />
            </td>
            <td>
              <Select className="rows__input rule-table__select" label={t.settings.ruleRule} value={rule} options={options} onChange={(value) => setRule(value as 'required' | 'excluded')} />
            </td>
            <td />
            <td className="rows__action">
              <button type="button" className="rows__button rows__button--add" title={t.settings.add} aria-label={t.settings.add} disabled={!canAdd} onClick={add}>
                <PlusIcon />
              </button>
            </td>
          </tr>
        </tfoot>
      </table>
      <div className="rule-take settings__help-scope" role="radiogroup" aria-label={t.settings.labelTakeTitle}>
        <label className="settings__check">
          <input type="radio" name={`${id}-take`} checked={anyLabel} onChange={() => put({ requiredLabels: [] })} />
          {t.settings.labelTake.any}
        </label>
        <span className="rule-take__last">
          <label className="settings__check">
            <input type="radio" name={`${id}-take`} checked={!anyLabel} disabled={anyLabel} onChange={() => {}} />
            {t.settings.labelTake.required}
          </label>
          <HelpTip text={t.settings.labelTakeHint} />
        </span>
      </div>
      <FieldNote error={errorOf('chain.requiredLabels')} />
      <FieldNote error={errorOf('chain.excludedLabels')} />
    </div>
  )
}

export interface MilestoneFieldsProps {
  level: 'shared' | 'project'
  rules: ChainRules
  inherited: ChainRules
  origins: Record<keyof ChainRules, RuleLevel>
  milestones: readonly string[]
  /** Why "Only milestones" cannot be picked: the tracker has none to name (the built-in one, BTN-769). */
  onlyUnavailable?: string
  /** A list as the draft keeps it, a line a milestone: a row being typed stays. */
  text: (key: MilestoneKey) => string
  /** The texts one edit changes, together: a pick of the mode may clear both lists. */
  onEdit: (changes: [MilestoneKey, string][]) => void
  errorOf: (field: string) => Notice | null
  marks: Marks
}

type MilestoneKey = 'requiredMilestones' | 'excludedMilestones'

/**
 * Which tasks of the tracker project are the project's (BTN-334): not a rule of the chain — a task left out is not the
 * project's at all. Kept as `requiredMilestones` and `excludedMilestones`.
 */
export function MilestoneFields({ level, rules, inherited, origins, milestones, onlyUnavailable, text, onEdit, errorOf, marks }: MilestoneFieldsProps) {
  const id = useId()
  const reading = useVocabularyReading()
  const tableDraft = useTableDraft()
  const pending = tableDraft?.draft.adding
  const effective = {
    requiredMilestones: pending?.requiredMilestones === undefined ? rules.requiredMilestones : linesOf(pending.requiredMilestones.value),
    excludedMilestones: pending?.excludedMilestones === undefined ? rules.excludedMilestones : linesOf(pending.excludedMilestones.value),
  }
  // "Only" with no milestone yet is "all" in the lists: the pick stays until one is added.
  const [picked, setPicked] = useState<MilestoneMode | null>(null)
  const stored = milestoneModeOf(effective)
  const mode = picked !== null && (stored === 'all' || stored === picked) ? picked : stored
  const own = level === 'project' && (origins.requiredMilestones === 'project' || origins.excludedMilestones === 'project' || pending?.requiredMilestones !== undefined || pending?.excludedMilestones !== undefined)
  const put = (next: Pick<ChainRules, MilestoneKey>) => {
    const keys = (['requiredMilestones', 'excludedMilestones'] as const).filter((key) => pending?.[key] !== undefined || JSON.stringify(next[key]) !== JSON.stringify(rules[key]))
    if (keys.length > 0) onEdit(keys.map((key) => [key, ruleText(next[key])]))
  }
  const pick = (next: MilestoneMode) => {
    setPicked(next)
    put(withMilestoneMode(effective, next))
  }
  const list = (key: MilestoneKey, other: MilestoneKey) => (
    <TagList
      field={key}
      label={t.settings.rule[key]}
      value={text(key)}
      add={t.settings.ruleAdd[key]}
      empty={t.settings.milestonesEmpty}
      suggest={withoutListed(milestones, text(other))}
      reading={reading}
      invalid={errorOf(`chain.${key}`) !== null}
      onChange={(value) => onEdit([[key, value]])}
    />
  )
  const count = (key: MilestoneKey) => {
    const names = tagsOf(text(key)).length
    return names > 0 && <span className="count-badge">{names}</span>
  }
  return (
    <div className={marks.box(['requiredMilestones', 'excludedMilestones'])}>
      <div className={own || level === 'shared' ? 'rule-take' : 'rule-take rule-table__inherited'} role="radiogroup" aria-label={t.settings.milestones}>
        {MODES.map((each) => {
          // A mode already stored stays pickable: the radio must not hide what the rules say.
          const off = each === 'only' && onlyUnavailable !== undefined && mode !== 'only'
          return (
            <label key={each} className="settings__check" title={off ? onlyUnavailable : undefined}>
              <input type="radio" name={`${id}-mode`} checked={mode === each} disabled={off} onChange={() => pick(each)} />
              {t.settings.milestoneMode[each]}
              {each === mode && each !== 'all' && count(each === 'only' ? 'requiredMilestones' : 'excludedMilestones')}
            </label>
          )
        })}
        {level === 'project' && (
          <Inherit
            own={own}
            shared={t.settings.milestoneMode[milestoneModeOf(inherited)]}
            onReset={() => {
              setPicked(null)
              put(inherited)
            }}
          />
        )}
        {marks.note('requiredMilestones')}
        {marks.note('excludedMilestones')}
      </div>
      {onlyUnavailable !== undefined && mode !== 'only' && <span className="rule-milestones__state">{onlyUnavailable}</span>}
      {mode === 'only' && list('requiredMilestones', 'excludedMilestones')}
      {(mode === 'except' || rules.excludedMilestones.length > 0) && (
        <>
          {mode === 'only' && <span className="rule-milestones__lead">{t.settings.milestonesBut} {count('excludedMilestones')}</span>}
          {list('excludedMilestones', 'requiredMilestones')}
        </>
      )}
      <FieldNote error={errorOf('chain.requiredMilestones')} />
      <FieldNote error={errorOf('chain.excludedMilestones')} />
    </div>
  )
}
