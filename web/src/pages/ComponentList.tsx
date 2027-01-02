import { useEffect, useState, type ReactNode } from 'react'
import { fits, systemOfEntry, type MachineChoice } from '../../../src/machine/choice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { anyForAll, entryName, listedMachines, systemsOf } from '../machineChoice.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { MachineMark, SystemMark } from '../ui/MachineIcon.js'
import { pressKey } from '../ui/press.js'
import { Tipped } from '../ui/Tipped.js'
import { ComponentEditor, ComponentRemoval, type ComponentRow } from './ComponentDialogs.js'
import { keepRows, useKeptRows } from './keptRows.js'
import { LABELS_ROUTE } from './LabelList.js'
import { NameCounts } from './NameCounts.js'
import type { PanelFields } from './projectSettingsFields.js'
import { Section, SwitchField } from './settingsParts.js'
import './componentList.css'

/** The first line of a Markdown description as plain text: no heading or list mark. */
export function firstLine(description: string): string {
  const line = description.split('\n').find((each) => each.trim() !== '') ?? ''
  return line.trim().replace(/^(#+|[-*+]|\d+[.)])\s+/, '')
}

type Open = { kind: 'edit'; row: ComponentRow | null } | { kind: 'remove'; row: ComponentRow } | null

const ROUTE = 'builtin/components'

/**
 * Asks for the project's components and labels when its source window opens (`on`), off the page's loader, so the tab
 * opened later finds its rows and the window does not shrink to "Loading…" on the switch (BTN-1499). A failure is the tab's.
 */
export function useEarlyRows(project: string, on: boolean): void {
  const { read } = useLive()
  useEffect(() => {
    if (on) for (const route of [ROUTE, LABELS_ROUTE]) keepRows(read, route, project).catch(() => {})
  }, [project, on])
}

/**
 * "Sessions must choose a component" (BTN-2615): the caller shows it where the tracker names a component or the switch
 * is on, since without one there is nothing to choose.
 */
export function ComponentRequiredSwitch({ fields }: { fields: PanelFields }) {
  const { marks, notes, on, edit } = fields
  return (
    <SwitchField
      className={marks.box('componentRequired')}
      label={t.components.required}
      hint={t.components.requiredHint}
      checked={on('componentRequired')}
      mark={marks.note('componentRequired')}
      onChange={(checked) => edit('componentRequired', checked)}
    >
      {notes('componentRequired')}
    </SwitchField>
  )
}

/**
 * "Components" of the built-in tracker's window (BTN-1288): the project's components in a table with their task counts. A
 * row opens its editor. The chain reads only their machines (BTN-2512), a column of a project with several. The switches
 * above the list are settings saved with the window (BTN-2514, BTN-2615).
 */
export function ComponentList({ project, fields }: { project: string; fields: PanelFields }) {
  const { marks, notes, on, edit } = fields
  const { rows, failure, load } = useKeptRows<ComponentRow>(ROUTE, project)
  const [open, setOpen] = useState<Open>(null)
  const { state } = useLive()
  const placed = state !== null && (listedMachines(state, project).length > 1 || rows?.some((row) => row.machines.length > 0) === true)

  const done = () => {
    setOpen(null)
    void load()
  }
  const count = (value: number) => (value === 0 ? <span className="component-list__none">{t.components.none}</span> : value)
  const named = (row: ComponentRow, label: ReactNode) => (
    <span className="component-list__name">
      {label}
      {row.fresh && <span className="chip label-list__fresh" title={t.components.freshTip}>{t.components.fresh}</span>}
    </span>
  )
  const missing = (
    <span className="chip component-list__missing" title={t.components.noDescriptionTip}>{t.components.noDescription}</span>
  )
  const columns: DataColumn<ComponentRow>[] = [
    {
      key: 'name',
      label: t.components.name,
      value: (row) => row.name,
      cell: (row) =>
        named(
          row,
          <button {...pressKey} type="button" className="component-list__label" aria-label={t.components.edit(row.name)} onClick={() => setOpen({ kind: 'edit', row })}>
            {row.name}
          </button>,
        ),
      width: (row) => named(row, <span className="component-list__label">{row.name}</span>),
    },
    {
      key: 'description',
      label: t.components.description,
      name: true,
      value: (row) => firstLine(row.description) || null,
      cell: (row) => {
        const line = firstLine(row.description)
        return line === '' ? missing : <div className="component-list__description">{line}</div>
      },
    },
    ...(placed
      ? [
          {
            key: 'machines',
            label: t.components.machines,
            lead: true,
            value: (row: ComponentRow) => (row.machines.length === 0 ? null : anyForAll(row.machines).map((entry) => entryName(state, entry)).join(', ') || null),
            cell: (row: ComponentRow) => <Machines state={state} project={project} choice={row.machines} />,
          },
        ]
      : []),
    { key: 'open', label: t.components.open, numeric: true, value: (row) => row.open, cell: (row) => count(row.open) },
    { key: 'total', label: t.components.total, numeric: true, value: (row) => row.total, cell: (row) => count(row.total) },
  ]
  const { search, table } = useDataTable({
    rows: rows ?? [],
    columns,
    rowKey: (row) => row.id,
    initial: { column: 'name', down: false },
    searchText: (row) => `${row.name}\n${row.description}`,
    opens: () => true,
    // A phone leaves the description out, only its absence is said.
    line: (row) => (
      <NameCounts name={columns[0]!.cell(row)} open={{ label: t.components.open, value: count(row.open) }} total={{ label: t.components.total, value: count(row.total) }}>
        {firstLine(row.description) === '' && <div>{missing}</div>}
        {placed && <Machines state={state} project={project} choice={row.machines} />}
      </NameCounts>
    ),
  })

  return (
    <Section
      title={t.components.title}
      hint={t.components.hint}
      className="component-list"
      aside={
        <button type="button" className="button button--small" onClick={() => setOpen({ kind: 'edit', row: null })}>
          {t.components.add}
        </button>
      }
    >
      <SwitchField
        className={marks.box('sessionComponents')}
        label={t.components.sessions}
        hint={t.components.sessionsHint}
        checked={on('sessionComponents')}
        mark={marks.note('sessionComponents')}
        onChange={(checked) => edit('sessionComponents', checked)}
      >
        {notes('sessionComponents')}
      </SwitchField>
      {((rows?.length ?? 0) > 0 || on('componentRequired')) && <ComponentRequiredSwitch fields={fields} />}
      {rows === null && failure === null && <p className="placeholder">{t.components.loading}</p>}
      {rows !== null && rows.length === 0 && <p className="placeholder">{on('sessionComponents') ? t.components.emptySessions : t.components.empty}</p>}
      {rows !== null && rows.length > 0 && (
        <>
          {search}
          {table}
        </>
      )}
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
      {open?.kind === 'edit' && (
        <ComponentEditor
          project={project}
          row={open.row}
          onRemove={open.row === null ? undefined : () => setOpen({ kind: 'remove', row: open.row! })}
          onDone={done}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'remove' && (
        <ComponentRemoval project={project} row={open.row} others={(rows ?? []).filter((each) => each.id !== open.row.id)} onDone={done} onClose={() => setOpen(null)} />
      )}
    </Section>
  )
}

/** Where a component's tasks run in one line: the first machine or system, "+N" for the rest, "none here" where the project has none of them. */
function Machines({ state, project, choice: saved }: { state: EvenKeelState; project: string; choice: MachineChoice }) {
  const words = t.machines.choice
  const choice = anyForAll(saved)
  const [first, ...rest] = choice
  if (first === undefined) return <span className="component-list__machines component-list__none">{words.any}</span>
  const system = systemOfEntry(first)
  const name = entryName(state, first)
  const listed = listedMachines(state, project)
  return (
    <span className="component-list__machines">
      {system === undefined ? <MachineMark id={first} size={18} /> : <SystemMark system={system} size={18} />}
      <span className="component-list__machine" title={name}>
        {name}
      </span>
      {rest.length > 0 && (
        <Tipped tip={rest.map((entry) => entryName(state, entry)).join(', ')} inline>
          <span className="tag">+{rest.length}</span>
        </Tipped>
      )}
      {!listed.some((id) => fits(choice, id, systemsOf(state))) && (
        <Tipped tip={words.noneHereTip} inline>
          <span className="chip component-list__missing">{words.noneHere}</span>
        </Tipped>
      )}
    </span>
  )
}
