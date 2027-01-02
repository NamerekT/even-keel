import type { ImportAuthor, ImportAuthorKind } from '../../../src/tracker/import.js'
import type { ImportPlanAuthor } from '../../../src/tracker/import-plan.js'
import { language, t } from '../i18n/index.js'
import { factsLine, useDataTable, type DataColumn } from '../ui/DataTable.js'
import { Select } from '../ui/Select.js'
import { authorKinds } from './authorPicks.js'
import { TransferBlock } from './TransferPlan.js'

const count = (value: number) => value.toLocaleString(language)

/**
 * The plan's authors in the import window (BTN-1416): a row an author of the tracker, by how much each wrote, and what
 * it becomes — the agent, the user or a person under their name. `onPick` — `null` once the import began: the pick is fixed.
 */
export function ImportAuthors({ authors, onPick }: { authors: readonly ImportPlanAuthor[]; onPick: ((author: ImportAuthor, as: ImportAuthorKind) => void) | null }) {
  const words = t.transfer.imports.authors
  const nameOf = (author: ImportPlanAuthor) => author.name ?? words.unnamed(author.kind)
  // The tasks an author created are a column of their own: the plan's "Changes" has no creations (BTN-1429).
  const figure = (key: 'tasks' | 'comments' | 'changes', label: string): DataColumn<ImportPlanAuthor> => ({
    key,
    label,
    numeric: true,
    value: (author) => author[key],
    cell: (author) => count(author[key]),
  })
  const columns: DataColumn<ImportPlanAuthor>[] = [
    { key: 'author', label: words.author, name: true, value: nameOf, cell: (author) => <span className={author.name === null ? 'transfer__muted' : 'transfer__author'}>{nameOf(author)}</span> },
    figure('tasks', t.transfer.counts.tasks),
    figure('comments', t.transfer.counts.comments),
    figure('changes', t.transfer.imports.counts.changes),
    {
      key: 'as',
      label: t.transfer.imports.statusBecomes,
      lead: true,
      value: (author) => words.kinds[author.as],
      width: () => '',
      cellClass: () => 'transfer__becomes',
      cell: (author) => (
        <Select
          className="add-package__input"
          label={words.pick(nameOf(author))}
          value={author.as}
          disabled={onPick === null}
          options={authorKinds(author).map((kind) => ({ value: kind, label: words.kinds[kind] }))}
          onChange={(as) => onPick?.(author, as as ImportAuthorKind)}
        />
      ),
    },
  ]
  const { search, table } = useDataTable({
    rows: authors,
    columns,
    rowKey: (author) => `${author.kind} ${author.name ?? '\u0000'}`,
    initial: { column: 'tasks', down: true },
    searchText: nameOf,
    line: factsLine(columns),
  })
  if (authors.length === 0) return null
  return (
    <TransferBlock title={words.title} help={words.tip}>
      {search}
      {table}
    </TransferBlock>
  )
}
