import { Fragment, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { language, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { FoldBody } from './Fold.js'
import { NewestFirstIcon, OldestFirstIcon } from './icons.js'
import { OrderGlide } from './OrderGlide.js'
import { pageOf } from './pageOf.js'
import { PAGE_SIZES, setPageSize, usePageSize } from './pageSize.js'
import { PageSizePick, Pager } from './Pager.js'
import { pressBlock } from './press.js'
import { Select } from './Select.js'
import { matchesSearch, sortRows, type TableSort } from './tableRows.js'
import { useSteady } from './useSteady.js'
import '../pages/settings.css'
import './dataTable.css'

export interface DataColumn<Row> {
  key: string
  label: string
  /** The head's tip. */
  tip?: string
  /** The name in the narrow list's pick of a sort, where `label` is too short to stand alone. */
  pick?: string
  /** Figures: at the right, and sorted from the largest at the first press. */
  numeric?: boolean
  /** A figure with a drawing after it: sorted as a number, held to the left with its head. */
  lead?: boolean
  /** The name of the row: it takes the width the other columns leave. */
  name?: boolean
  /** The row's own buttons: no head to sort by; `label` names the column for a screen reader. */
  actions?: boolean
  /** What the column sorts by; `null` — the cell is empty, and the row stands last in either direction. */
  value: (row: Row) => string | number | null
  cell: (row: Row) => ReactNode
  /** What the column is measured by, where `cell` draws more than its width needs: a tip around a figure. */
  width?: (row: Row) => ReactNode
  /** Names rows that are as wide as each other, so that one of them is measured; a text of `width` needs none. */
  widthKey?: (row: Row) => string
  cellClass?: (row: Row) => string | undefined
  cellTitle?: (row: Row) => string | undefined
  cellStyle?: (row: Row) => CSSProperties
}

/** What a row's own lines on a narrow screen open it with. */
export interface RowKey {
  id: string
  open: boolean
  toggle: () => void
}

export interface DataTableOptions<Row> {
  rows: readonly Row[]
  columns: readonly DataColumn<Row>[]
  rowKey: (row: Row) => string
  /** The sort at first, and the one taken while the picked column is not shown. */
  initial: TableSort
  /** What the search looks through; none — the table has no search. */
  searchText?: (row: Row) => string
  /** A row that always stands last: out of the count of pages, and out of a search. */
  pinned?: (row: Row) => boolean
  /** What a press on a row unfolds under it; `narrow` — for a narrow screen's list. */
  detail?: (row: Row, narrow: boolean) => ReactNode
  /** A row that opens something elsewhere: a press anywhere on it goes to the button of its cells that has `pressKey`. */
  opens?: (row: Row) => boolean
  /**
   * More than four columns: a narrow screen draws each row by these lines and picks the sort from a list. Without it the
   * narrow table keeps its heads, the name on a line of its own and the figures under it in equal columns.
   */
  line?: (row: Row, key: RowKey) => ReactNode
  /** Starts the ids of the unfolded parts. */
  id?: string
}

/**
 * The one table of figures (docs/design/table.md, BTN-2790): it sorts by any column, holds its columns' widths, and past
 * 16 rows is cut into pages and searched. `search` stands beside the table's title, `table` where the table goes; the
 * caller leaves out `search` while its block is folded.
 */
export function useDataTable<Row>({ rows, columns, rowKey, initial, searchText, pinned, detail, opens: opensElsewhere, line, id }: DataTableOptions<Row>): { search: ReactNode; table: ReactNode } {
  const narrow = useNarrow()
  const size = usePageSize()
  const [sort, setSort] = useState(initial)
  const [query, setQuery] = useState('')
  // The place of the first row shown, not the page's number: another number of rows on a page keeps that row in sight.
  const [start, setStart] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const hold = useSteady()
  const foot = useRef<HTMLDivElement>(null)
  const items = useRef<HTMLUListElement>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  const ownId = useId()

  // A period with nothing in it has no column with a value; the caller draws its own empty line.
  if (columns.length === 0) return { search: false, table: null }

  const column = columns.find((each) => each.key === sort.column) ?? columns.find((each) => each.key === initial.column) ?? columns[0]!
  const loose = pinned === undefined ? rows : rows.filter((row) => !pinned(row))
  const sorted = sortRows(loose, column.value, sort.down, rowKey, language)
  const paged = loose.length > PAGE_SIZES[0]
  const searched = paged && searchText !== undefined && query.trim() !== ''
  const found = searched ? sorted.filter((row) => matchesSearch(searchText(row), query)) : sorted
  const view = paged ? pageOf(found, Math.floor(start / size), size) : pageOf(found, 0, Math.max(found.length, 1))
  const shown = pinned !== undefined && !searched && view.page === view.pages - 1 ? [...view.items, ...rows.filter(pinned)] : view.items
  // Of every row's place, not the shown ones': a search and a turned page are no new order.
  const order = sorted.map(rowKey).join('\n')

  const sortBy = (next: TableSort) => {
    setSort(next)
    setStart(0)
  }
  const search = (value: string, field: HTMLElement) => {
    hold(field)
    setQuery(value)
    setStart(0)
  }

  const opensOf = (row: Row) => detail !== undefined && !pinned?.(row)
  const keyOf = (row: Row): RowKey => {
    const key = rowKey(row)
    return { id: `${id ?? ownId}-${key}`, open: open === key, toggle: () => setOpen(open === key ? null : key) }
  }

  const room = (each: DataColumn<Row>) => {
    const measured = new Map<string, ReactNode>()
    for (const row of rows) {
      const content = (each.width ?? each.cell)(row)
      const key = each.widthKey?.(row) ?? (typeof content === 'string' || typeof content === 'number' ? `=${content}` : `#${rowKey(row)}`)
      if (!measured.has(key))
        measured.set(
          key,
          <div key={key} className={each.cellClass?.(row)}>
            {content}
          </div>,
        )
    }
    return (
      <div className="data-table__room" aria-hidden="true" inert>
        {[...measured.values()]}
      </div>
    )
  }

  const table = () => (
    <div className="data-table__scroll">
      <OrderGlide list={body} order={order} />
      <table className={narrow ? 'data-table data-table--rows data-table--cards' : 'data-table data-table--rows'} style={{ '--figures': columns.filter((each) => !each.name).length } as CSSProperties}>
        <thead>
          <tr>
            {columns.map((each) => (
              <th
                key={each.key}
                scope="col"
                className={classes(figureClass(each), each.name && 'data-table__name')}
                aria-label={each.actions ? each.label : undefined}
                aria-sort={each.actions ? undefined : column.key === each.key ? (sort.down ? 'descending' : 'ascending') : 'none'}
              >
                {!each.actions && (
                  <button
                    type="button"
                    className="data-table__sort"
                    title={each.tip}
                    onClick={() => sortBy(column.key === each.key ? { column: each.key, down: !sort.down } : { column: each.key, down: each.numeric === true })}
                  >
                    {each.label}
                    {column.key === each.key && (
                      <span className="data-table__arrow" aria-hidden="true">
                        {sort.down ? '↓' : '↑'}
                      </span>
                    )}
                  </button>
                )}
                {!each.name && room(each)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {shown.map((row) => {
            const key = keyOf(row)
            const opens = opensOf(row)
            return (
              <Fragment key={rowKey(row)}>
                <tr
                  data-glide={rowKey(row)}
                  className={classes((opens || opensElsewhere?.(row)) && 'data-table__row', opens && key.open && 'data-table__row--open')}
                  {...(opensElsewhere?.(row) && pressBlock)}
                  {...(opens && {
                    tabIndex: 0,
                    'aria-expanded': key.open,
                    'aria-controls': key.id,
                    onClick: key.toggle,
                    onKeyDown: (event) => {
                      // A link inside the row keeps its own Enter.
                      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                      event.preventDefault()
                      key.toggle()
                    },
                  })}
                >
                  {columns.map((each) => (
                    <td
                      key={each.key}
                      className={classes(figureClass(each), each.name && 'data-table__name', each.cellClass?.(row))}
                      title={each.cellTitle?.(row)}
                      style={each.cellStyle?.(row)}
                    >
                      {each.cell(row)}
                    </td>
                  ))}
                </tr>
                {opens && (
                  <tr className="data-table__detail" data-glide={key.open ? `${rowKey(row)} detail` : undefined}>
                    <td colSpan={columns.length}>
                      <FoldBody id={key.id} className="data-table__fold" open={key.open}>
                        {() => detail!(row, false)}
                      </FoldBody>
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  const list = () => {
    const direction = sort.down ? t.table.descending : t.table.ascending
    return (
      <div>
        <div className="data-table-sort">
          <label className="data-table-sort__by">
            {t.table.sortBy}
            <Select
              value={column.key}
              options={columns.filter((each) => !each.actions).map((each) => ({ value: each.key, label: each.pick ?? each.label }))}
              onChange={(key) => {
                const picked = columns.find((each) => each.key === key)
                if (picked !== undefined && picked.key !== column.key) sortBy({ column: picked.key, down: picked.numeric === true })
              }}
            />
          </label>
          <button type="button" className="icon-button" aria-label={direction} title={direction} onClick={() => sortBy({ column: column.key, down: !sort.down })}>
            {sort.down ? <NewestFirstIcon /> : <OldestFirstIcon />}
          </button>
        </div>
        <OrderGlide list={items} order={order} />
        <ul ref={items} className="data-table-list">
          {shown.map((row) => {
            const key = keyOf(row)
            const opens = opensOf(row)
            return (
              <li key={rowKey(row)} data-glide={rowKey(row)} className={classes('data-table-list__item', key.open && 'data-table-list__item--open')}>
                <div {...((opens || opensElsewhere?.(row)) && pressBlock)} className="data-table-list__row">
                  {line!(row, key)}
                </div>
                {opens && (
                  <FoldBody id={key.id} open={key.open}>
                    {() => detail!(row, true)}
                  </FoldBody>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return {
    search: paged && searchText !== undefined && (
      // The field may stand in a block's head, which folds at a press on it.
      <div className="data-table-find" onClick={(event) => event.stopPropagation()}>
        <input
          className="settings__text data-table-find__field"
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t.table.find}
          aria-label={t.table.find}
          value={query}
          onChange={(event) => search(event.target.value, event.target)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || query === '') return
            // The window the table stands in closes only at the next Escape.
            event.preventDefault()
            event.stopPropagation()
            search('', event.currentTarget)
          }}
        />
      </div>
    ),
    table: (
      <div className="data-table-block">
        {narrow && line !== undefined ? list() : table()}
        {searched && found.length === 0 && <p className="placeholder data-table__none">{t.table.none}</p>}
        {paged && found.length > 0 && (
          <div ref={foot}>
            <Pager
              label={t.table.pages}
              text={t.pager.range(view.from, view.to, found.length)}
              page={view.page}
              last={view.page === view.pages - 1}
              end={view.pages - 1}
              touch
              onPage={(page) => {
                hold(foot.current)
                setStart(page * size)
              }}
            >
              <PageSizePick
                size={size}
                onPick={(next) => {
                  hold(foot.current)
                  setStart(view.from - 1)
                  setPageSize(next)
                }}
              />
            </Pager>
          </div>
        )}
      </div>
    ),
  }
}

/**
 * A `line` for a table with nothing of its own to show on a narrow screen: the first column's cell over the others,
 * each captioned by its head; a text takes a line of its own, figures stand three in a row.
 */
export const factsLine =
  <Row,>(columns: readonly DataColumn<Row>[]) =>
  (row: Row): ReactNode => {
    const [first, ...rest] = columns
    return (
      <>
        <div className={first!.cellClass?.(row)}>{first!.cell(row)}</div>
        <dl className="data-table-facts">
          {rest.map((column) => (
            <div key={column.key} className={column.numeric ? undefined : 'data-table-facts__wide'}>
              <dt>{column.actions ? null : column.label}</dt>
              <dd className={column.cellClass?.(row)}>{column.cell(row)}</dd>
            </div>
          ))}
        </dl>
      </>
    )
  }

const figureClass = <Row,>(column: DataColumn<Row>) => (column.lead ? 'data-table__lead' : column.numeric && 'data-table__num')

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ') || undefined
