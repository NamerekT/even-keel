import { useState, type ReactNode } from 'react'
import type { BuiltinLabel } from '../../../src/builtin/labels.js'
import type { ChainRules } from '../../../src/chain/rules.js'
import { say, t } from '../i18n/index.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { pressKey } from '../ui/press.js'
import { LabelEditor, LabelMerge, LabelRemoval, meaningOf } from './LabelDialogs.js'
import { useKeptRows } from './keptRows.js'
import { NameCounts } from './NameCounts.js'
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
  const named = (row: BuiltinLabel, label: ReactNode) => (
    <span className="component-list__name">
      {label}
      {row.builtin && <span className="tag" title={t.labels.builtinTip}>{t.labels.builtin}</span>}
      {row.fresh && <span className="chip label-list__fresh" title={t.labels.freshTip}>{t.labels.fresh}</span>}
    </span>
  )
  const plain = (row: BuiltinLabel) => <span className="component-list__label">{row.name}</span>
  const columns: DataColumn<BuiltinLabel>[] = [
    {
      key: 'name',
      label: t.labels.name,
      // Even Keel's own stand first in the order of names.
      value: (row) => `${row.builtin ? 0 : 1} ${row.name}`,
      cell: (row) =>
        named(
          row,
          row.builtin ? (
            plain(row)
          ) : (
            <button {...pressKey} type="button" className="component-list__label" aria-label={t.labels.edit(row.name)} onClick={() => setOpen({ kind: 'edit', row })}>
              {row.name}
            </button>
          ),
        ),
      width: (row) => named(row, plain(row)),
    },
    {
      key: 'meaning',
      label: t.labels.meaning,
      name: true,
      value: (row) => meaningOf(row) || null,
      cell: (row) => {
        const meaning = meaningOf(row)
        return meaning === '' ? <span className="chip label-list__missing">{t.labels.noMeaning}</span> : <div className="label-list__meaning">{meaning}</div>
      },
    },
    { key: 'open', label: t.labels.open, numeric: true, value: (row) => row.open, cell: (row) => count(row.open) },
    { key: 'total', label: t.labels.total, numeric: true, value: (row) => row.total, cell: (row) => count(row.total) },
  ]
  const { search, table } = useDataTable({
    rows: rows ?? [],
    columns,
    rowKey: (row) => row.name,
    initial: { column: 'name', down: false },
    searchText: (row) => `${row.name}\n${meaningOf(row)}`,
    opens: (row) => !row.builtin,
    line: (row) => (
      <NameCounts name={columns[0]!.cell(row)} open={{ label: t.labels.open, value: count(row.open) }} total={{ label: t.labels.total, value: count(row.total) }}>
        <div>{columns[1]!.cell(row)}</div>
      </NameCounts>
    ),
  })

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
        <>
          {search}
          {table}
        </>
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
