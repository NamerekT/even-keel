import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { ruleKey, type RuleFile, type RuleFileSwitches, type RulePlace, type RuleRef } from '../../../src/projects/ruleFiles.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import type { Loaded } from '../tools/useToolsViews.js'
import { SectionLabel } from '../ui/blocks.js'
import { Loading } from '../ui/Loader.js'
import { masksOf } from './projectForm.js'
import { baseOf, choiceOf, fieldKey, heldOf, heldValues, inherits, sameHeld, type HeldValue, type RuleField, type RuleLevels, type RuleValue } from './ruleFileRows.js'
import { FieldHead, FieldNote, Section, shown, SwitchField, type Inheritance } from './settingsParts.js'
import './ruleFiles.css'

type Rule = RuleRef & RuleFile

const rulesAt = (place: RulePlace, files: readonly RuleFile[]): Rule[] => files.map((file) => ({ place, ...file }))

/** Settings → Sessions: the rules files every project inherits, read when the section opens (BTN-2184). */
export function SharedRuleFiles() {
  const { state, read } = useLive()
  const [files, setFiles] = useState<RuleFile[] | 'failed' | null>(null)
  useEffect(() => {
    let live = true
    read<RuleFile[]>('rules/list', {}).then(
      (found) => live && setFiles(found),
      () => live && setFiles('failed'),
    )
    return () => {
      live = false
    }
  }, [])
  const text = t.settings.ruleFiles
  const rules = Array.isArray(files) ? rulesAt('user', files) : []
  const { row, failure } = useRules(null, rules, { shared: state?.config.shared.ruleFiles ?? {}, own: null }, true)

  return (
    <Section title={text.title} hint={text.hint}>
      <Loading busy={files === null} label={text.loading}>
        {files === 'failed' ? <p className="file-rules__empty">{text.unknown}</p> : <Rules rules={rules} empty={text.sharedEmpty} row={row} />}
      </Loading>
      <FieldNote error={failure} />
    </Section>
  )
}

/** A project's Sessions tab: the shared rules files with what the project changes in them, then its own. */
export function ProjectRuleFiles({ project, loaded, plain }: { project: string; loaded: Loaded | undefined; plain: boolean }) {
  const { state } = useLive()
  const text = t.settings.ruleFiles
  const files = loaded?.state === 'ready' ? loaded.view?.ruleFiles : undefined
  const shared = rulesAt('user', files?.user ?? [])
  const own = rulesAt('project', files?.project ?? [])
  const levels = { shared: state?.config.shared.ruleFiles ?? {}, own: state?.config.projects[project]?.ownRuleFiles ?? {} }
  // Without git there is no merge to hold for shots.
  const { row, failure } = useRules(project, [...shared, ...own], levels, !plain)
  const unknown = <p className="file-rules__empty">{text.unknown}</p>

  return (
    <Section title={text.title} hint={text.hint}>
      <Loading busy={loaded === undefined || loaded.state === 'loading'} label={text.loading}>
        {files === undefined ? (
          unknown
        ) : (
          <>
            <div className="file-rules__group">
              <SectionLabel>{text.shared}</SectionLabel>
              <Rules rules={shared} empty={text.sharedEmpty} row={row} />
            </div>
            <div className="file-rules__group">
              <SectionLabel>{text.own}</SectionLabel>
              {files.project === null ? unknown : <Rules rules={own} empty={plain ? text.ownEmptyPlain : text.ownEmpty} row={row} />}
            </div>
          </>
        )}
      </Loading>
      <FieldNote error={failure} />
    </Section>
  )
}

/** Applied at once, as a notice's switch is: a key per field of a rule, so a press holds nothing but itself. */
function useRules(project: string | null, rules: readonly Rule[], levels: RuleLevels, merges: boolean): { row: (rule: Rule) => ReactNode; failure: Notice | null } {
  const { send, failure } = useCommand()
  const held = useOptimistic<HeldValue>(
    heldValues(rules, levels),
    (key, value) => {
      const at = key.lastIndexOf('|')
      const rule = rules.find((each) => ruleKey(each) === key.slice(0, at))!
      return send('rules/set', { project, place: rule.place, file: rule.file, switches: { [key.slice(at + 1)]: value } })
    },
    sameHeld,
  )
  const row = (rule: Rule) => {
    const base = baseOf(rule, levels)
    const own = (field: RuleField) => held.shown(fieldKey(rule, field), heldOf(rule, field, levels))
    return (
      <RuleBox
        key={ruleKey(rule)}
        rule={rule}
        values={{ ...base, ...Object.fromEntries((Object.keys(base) as RuleField[]).flatMap((field) => (own(field) === null ? [] : [[field, own(field)]]))) }}
        busy={(field) => held.busy(fieldKey(rule, field))}
        inherit={(field) =>
          inherits(rule, levels) ? { own: own(field) !== null, shared: shown(base[field]), onReset: () => held.set(fieldKey(rule, field), null) } : undefined
        }
        merges={merges}
        onChange={(field, value) => held.set(fieldKey(rule, field), choiceOf(rule, field, value, levels))}
      />
    )
  }
  return { row, failure }
}

function Rules({ rules, empty, row }: { rules: Rule[]; empty: string; row: (rule: Rule) => ReactNode }) {
  return rules.length === 0 ? <p className="file-rules__empty">{empty}</p> : <div className="file-rules">{rules.map(row)}</div>
}

function RuleBox({
  rule,
  values,
  busy,
  inherit,
  merges,
  onChange,
}: {
  rule: Rule
  values: RuleFileSwitches
  busy: (field: RuleField) => boolean
  inherit: (field: RuleField) => Inheritance | undefined
  merges: boolean
  onChange: (field: RuleField, value: RuleValue) => void
}) {
  const text = t.settings.ruleFiles
  const id = useId()
  const field = (key: 'on' | 'strict' | 'shots', label: string, hint: string) => (
    <SwitchField
      className="settings__field"
      label={label}
      hint={hint}
      checked={values[key]}
      disabled={key !== 'on' && !values.on}
      busy={busy(key)}
      inherit={inherit(key)}
      onChange={(checked) => onChange(key, checked)}
    />
  )
  return (
    <div className="file-rule" role="group" aria-labelledby={id}>
      <div className="file-rule__head">
        <span id={id} className="file-rule__name">
          {rule.file}
        </span>
        {rule.paths.length === 0 ? (
          <span className="file-rule__always">{text.always}</span>
        ) : (
          <span className="file-rule__masks" role="list" aria-label={text.masks}>
            {rule.paths.map((mask) => (
              <span key={mask} role="listitem" className="file-rule__mask">
                {mask}
              </span>
            ))}
          </span>
        )}
      </div>
      {field('on', text.on, text.onHint)}
      {rule.paths.length > 0 && (
        <>
          {field('strict', text.strict, text.strictHint)}
          {merges && field('shots', t.settings.standards.shots, text.shotsHint)}
          <Except
            value={values.except}
            disabled={!values.on || !(values.strict || (merges && values.shots))}
            busy={busy('except')}
            inherit={inherit('except')}
            onChange={(masks) => onChange('except', masks)}
          />
        </>
      )}
    </div>
  )
}

/** Typed here and sent on leaving the field: a command per letter would save half a mask. */
function Except({ value, disabled, busy, inherit, onChange }: { value: string[]; disabled: boolean; busy: boolean; inherit?: Inheritance; onChange: (masks: string[]) => void }) {
  const text = t.settings.ruleFiles
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  const commit = () => {
    if (typed === null) return
    const masks = [...new Set(masksOf(typed))]
    setTyped(null)
    if (!sameHeld(masks, value)) onChange(masks)
  }
  return (
    <div className="settings__field settings__stack">
      <FieldHead label={text.except} hint={text.exceptHint} htmlFor={id} inherit={inherit} />
      <textarea
        id={id}
        className="settings__text settings__text--mono file-rule__except"
        rows={1}
        spellCheck={false}
        placeholder="**/*.test.*"
        disabled={disabled}
        aria-busy={busy || undefined}
        value={typed ?? value.join(', ')}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
      />
    </div>
  )
}
