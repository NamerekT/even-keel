import { useState, type KeyboardEvent } from 'react'
import type { BuiltinLabel } from '../../../src/builtin/labels.js'
import type { ChainRules } from '../../../src/chain/rules.js'
import { MEANING_LIMIT } from '../../../src/tracker/labels.js'
import { t } from '../i18n/index.js'
import { Band, Fact, FactList } from '../ui/blocks.js'
import { Select } from '../ui/Select.js'
import { Modal, useWrite } from './ComponentDialogs.js'
import { labelRule, mergeEffect } from './labelRules.js'
import { FieldHead } from './settingsParts.js'
import './componentList.css'

/** What a label means: Even Keel's own say it in the page's language. */
export const meaningOf = ({ name, builtin, meaning }: { name: string; builtin: boolean; meaning?: string }): string =>
  (builtin ? t.labels.meanings[name.toLocaleLowerCase()] : meaning) ?? ''

function Counts({ row }: { row: BuiltinLabel }) {
  return (
    <FactList className="component-dialog__facts">
      <Fact label={t.labels.openCount}>
        <dd>{row.open}</dd>
      </Fact>
      <Fact label={t.labels.closedCount}>
        <dd>{row.total - row.open}</dd>
      </Fact>
    </FactList>
  )
}

/**
 * Creating a label (`row` null) or changing one: its name and its meaning. `task` — the card asks for a new label's
 * meaning (`name` is the typed one) and the label goes on the task by the same write. A session's label may be saved
 * as it is: that is how a person accepts it.
 */
export function LabelEditor({ project, row, name: typed = '', task, onRemove, onMerge, onDone, onClose }: {
  project: string
  row: BuiltinLabel | null
  name?: string
  task?: string
  onRemove?: () => void
  onMerge?: () => void
  onDone: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(row?.name ?? typed)
  const [meaning, setMeaning] = useState(row?.meaning ?? '')
  const { busy, failure, run } = useWrite(onDone)
  const changed = row === null ? meaning.trim() !== '' : row.fresh || name !== row.name || meaning !== row.meaning
  const ready = name.trim() !== '' && changed && !busy
  const save = () => {
    if (!ready) return
    if (task !== undefined) void run('builtin/labels', { task, add: [name.trim()], meaning })
    else void run('builtin/label', { project, from: row?.name ?? null, name: name.trim(), meaning })
  }
  // A meaning is one phrase: Enter saves it, as it does in the name.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    save()
  }
  // The field to fill takes the focus; a label with both only opens, so a phone's keyboard stays down.
  const first = row === null && typed === '' ? 'name' : (row?.meaning ?? '') === '' ? 'meaning' : null
  return (
    <Modal
      title={row === null ? t.labels.newTitle : t.labels.editTitle(row.name)}
      onClose={onClose}
      onSubmit={save}
      failure={failure}
      busy={busy}
      foot={
        <>
          {onRemove !== undefined && (
            <button type="button" className="button component-dialog__remove" disabled={busy} onClick={onRemove}>
              {t.labels.remove}
            </button>
          )}
          {onMerge !== undefined && (
            <button type="button" className="button" disabled={busy} onClick={onMerge}>
              {t.labels.merge}
            </button>
          )}
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t.labels.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={!ready}>
            {task !== undefined ? t.labels.createForTask : row === null ? t.labels.create : t.labels.save}
          </button>
        </>
      }
    >
      {row !== null && <Counts row={row} />}
      <div className="settings__field">
        <FieldHead label={t.labels.nameField} htmlFor="label-name" />
        <input
          id="label-name"
          className="settings__text"
          autoComplete="off"
          data-focus={first === 'name' || undefined}
          value={name}
          disabled={busy}
          aria-invalid={failure?.code === 'builtin.labelTaken'}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="settings__field">
        <FieldHead label={t.labels.meaningField} hint={t.labels.meaningHint} htmlFor="label-meaning" />
        <textarea
          id="label-meaning"
          className="settings__text"
          rows={2}
          maxLength={MEANING_LIMIT}
          data-focus={first === 'meaning' || undefined}
          placeholder={t.labels.meaningPlaceholder}
          value={meaning}
          disabled={busy}
          onChange={(event) => setMeaning(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
    </Modal>
  )
}

/** Deleting a label takes it off every task; one the chain rules name says what the chain does without it. */
export function LabelRemoval({ project, row, rules, onDone, onClose }: { project: string; row: BuiltinLabel; rules: ChainRules; onDone: () => void; onClose: () => void }) {
  const { busy, failure, run } = useWrite(onDone)
  const rule = labelRule(rules, row.name)
  return (
    <Modal
      title={t.labels.removeTitle(row.name)}
      onClose={onClose}
      onSubmit={() => {
        if (!busy) void run('builtin/label/delete', { project, name: row.name })
      }}
      failure={failure}
      busy={busy}
      foot={
        <>
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t.labels.cancel}
          </button>
          <button type="submit" className="button button--danger" disabled={busy}>
            {t.labels.remove}
          </button>
        </>
      }
    >
      <p className="label-dialog__text">{t.labels.removeText(row.total)}</p>
      {rule !== null && <Band tone="warn">{rule === 'excluded' ? t.labels.removeExcluded(row.open) : t.labels.removeRequired}</Band>}
    </Modal>
  )
}

/** Merging: every task of the label gets another one in its place, and the chain rules that name it follow. */
export function LabelMerge({ project, row, others, rules, onDone, onClose }: { project: string; row: BuiltinLabel; others: BuiltinLabel[]; rules: ChainRules; onDone: () => void; onClose: () => void }) {
  // Nothing picked to begin with: a merge cannot be taken back.
  const [to, setTo] = useState('')
  const { busy, failure, run } = useWrite(onDone)
  const effect = to === '' ? null : mergeEffect(rules, row.name, to)
  return (
    <Modal
      title={t.labels.mergeTitle(row.name)}
      onClose={onClose}
      onSubmit={() => {
        if (!busy && to !== '') void run('builtin/label/delete', { project, name: row.name, to })
      }}
      failure={failure}
      busy={busy}
      foot={
        <>
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t.labels.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={busy || to === ''}>
            {t.labels.mergeDo}
          </button>
        </>
      }
    >
      <div className="settings__field">
        <FieldHead label={t.labels.mergeTo} />
        <Select
          value={to}
          label={t.labels.mergeTo}
          face={to === '' ? { label: t.labels.mergePick } : undefined}
          className="settings__text"
          disabled={busy}
          options={others.map((each) => ({ value: each.name, label: each.name, note: meaningOf(each) || undefined }))}
          onChange={setTo}
        />
      </div>
      {to !== '' && <p className="label-dialog__text">{t.labels.mergeText(row.name, to, row.total)}</p>}
      {effect !== null && <Band tone="warn">{(effect.kind === 'moves' ? t.labels.mergeRule : t.labels.mergeInto)[effect.rule](to)}</Band>}
    </Modal>
  )
}
