import { useState } from 'react'
import type { BuiltinLabel } from '../../../src/builtin/labels.js'
import type { ChainRules } from '../../../src/chain/rules.js'
import { say, t } from '../i18n/index.js'
import { PencilIcon } from '../ui/icons.js'
import { LabelEditor, LabelMerge, LabelRemoval, meaningOf } from './LabelDialogs.js'
import { useKeptRows } from './keptRows.js'
import type { PanelFields } from './projectSettingsFields.js'
import { Section, SwitchField } from './settingsParts.js'
import './componentList.css'

type Open = { kind: 'edit'; row: BuiltinLabel | null } | { kind: 'remove' | 'merge'; row: BuiltinLabel } | null

export const LABELS_ROUTE = 'builtin/labels/list'

/**
 * "Labels" of the built-in tracker's window (BTN-2279): the project's labels with their meanings and task counts, Even
 * Keel's own first. A row opens its editor, and from it the merge and the deletion; the edits land at once, while the
 * switch above the list is a setting saved with the window.
 */
export function LabelList({ project, rules, fields }: { project: string; rules: ChainRules; fields: PanelFields }) {
  const { rows, failure, load } = useKeptRows<BuiltinLabel>(LABELS_ROUTE, project)
  const [open, setOpen] = useState<Open>(null)
  const { marks, notes, on, edit } = fields

  const close = () => setOpen(null)
  const done = () => {
    close()
    void load()
  }
  const count = (value: number) => (value === 0 ? <span className="component-list__none">{t.labels.none}</span> : value)
  const cells = (row: BuiltinLabel) => {
    const meaning = meaningOf(row)
    return (
      <>
        <span className="component-list__name">
          <span className="component-list__label">{row.name}</span>
          {row.builtin && <span className="tag" title={t.labels.builtinTip}>{t.labels.builtin}</span>}
          {row.fresh && <span className="chip label-list__fresh" title={t.labels.freshTip}>{t.labels.fresh}</span>}
        </span>
        <span className="label-list__meaning">{meaning === '' ? <span className="chip label-list__missing">{t.labels.noMeaning}</span> : meaning}</span>
        <span className="component-list__count component-list__count--open">{count(row.open)}</span>
        <span className="component-list__count">{count(row.total)}</span>
      </>
    )
  }

  return (
    <Section
      title={t.labels.title}
      hint={t.labels.hint}
      className="component-list label-list"
      aside={
        <button type="button" className="button button--small" onClick={() => setOpen({ kind: 'edit', row: null })}>
          {t.labels.add}
        </button>
      }
    >
      <SwitchField
        className={marks.box('sessionLabels')}
        label={t.labels.sessions}
        hint={t.labels.sessionsHint}
        checked={on('sessionLabels')}
        mark={marks.note('sessionLabels')}
        onChange={(checked) => edit('sessionLabels', checked)}
      >
        {notes('sessionLabels')}
      </SwitchField>
      {rows === null && failure === null && <p className="placeholder">{t.labels.loading}</p>}
      {rows !== null && (
        <div className="component-list__table">
          <div className="component-list__head" aria-hidden="true">
            <span>{t.labels.name}</span>
            <span className="label-list__meaning">{t.labels.meaning}</span>
            <span className="component-list__count">{t.labels.open}</span>
            <span className="component-list__count">{t.labels.total}</span>
            <span />
          </div>
          <ul className="component-list__rows">
            {rows.map((row) => (
              <li key={row.name}>
                {row.builtin ? (
                  <div className="component-list__row component-list__row--fixed">
                    {cells(row)}
                    <span className="component-list__pencil" aria-hidden="true" />
                  </div>
                ) : (
                  <button type="button" className="component-list__row" aria-label={t.labels.edit(row.name)} onClick={() => setOpen({ kind: 'edit', row })}>
                    {cells(row)}
                    <span className="component-list__pencil" aria-hidden="true">
                      <PencilIcon />
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
      {open?.kind === 'edit' && (
        <LabelEditor
          project={project}
          row={open.row}
          onRemove={open.row === null ? undefined : () => setOpen({ kind: 'remove', row: open.row! })}
          onMerge={open.row === null ? undefined : () => setOpen({ kind: 'merge', row: open.row! })}
          onDone={done}
          onClose={close}
        />
      )}
      {open?.kind === 'remove' && <LabelRemoval project={project} row={open.row} rules={rules} onDone={done} onClose={close} />}
      {open?.kind === 'merge' && (
        <LabelMerge project={project} row={open.row} others={(rows ?? []).filter((each) => each.name !== open.row.name)} rules={rules} onDone={done} onClose={close} />
      )}
    </Section>
  )
}
