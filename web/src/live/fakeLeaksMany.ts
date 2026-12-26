import type { LeaksInventory, StatsLeaks } from '../../../src/stats/leaks.js'

/** Rows of every finding under `?stats=many`, and how many more the finding counted than it lists. */
const ROWS = 30
const UNLISTED = 7
const LONG = 'warehouse/reconciliation/overnight-imports/partners/shared-components'
const TITLES = ['Server frame', 'The export of a year of orders keeps the chosen columns, their widths and the sorting through a reload of the page', 'Project page']

/** `rows` told again and again up to `ROWS`, each copy smaller than the one before it. */
function stretch<T>(rows: readonly T[], change: (row: T, index: number, less: (value: number) => number) => T): T[] {
  if (rows.length === 0) return []
  const first = rows[0]!
  return Array.from({ length: ROWS }, (_, index) =>
    index === 0 ? first : change(rows[index % rows.length]!, index, (value) => Math.max(1, Math.round((value * (ROWS - index)) / ROWS))),
  )
}

const pathAt = (path: string, index: number) => (index % 3 === 0 ? path.replace('src/', `src/${index}/`) : `src/${LONG}/${index}/${path.slice(path.lastIndexOf('/') + 1).replace('.', `-with-a-very-long-name-of-its-own-${index}.`)}`)
const titleAt = (index: number) => TITLES[index % TITLES.length]!

/** `?stats=many`: thirty rows a finding, long names among them, and more counted than listed. */
export function manyLeaks(leaks: StatsLeaks): StatsLeaks {
  const { key } = leaks
  const task = (index: number) => (index % 7 === 6 ? null : `${key}-${1_000 + index}`)
  const estimates = leaks.overEstimate.rows
  return {
    ...leaks,
    reread: { ...leaks.reread, files: stretch(leaks.reread.files, (row, index, less) => ({ path: pathAt(row.path, index), repeats: less(61) })) },
    loops: {
      ...leaks.loops,
      count: ROWS + UNLISTED,
      rows: stretch(leaks.loops.rows, (row, index, less) => ({
        ...row,
        task: task(index),
        title: titleAt(index),
        brief: index % 2 === 0 ? row.brief : `Bash npm test -- ${LONG}/${index}/orders.test.ts --reporter=dot --bail 1 > .temp/full.log 2>&1; tail -40 .temp/full.log`,
        times: 3 + less(6),
      })),
    },
    ramp: { ...leaks.ramp, count: ROWS + UNLISTED, rows: stretch(leaks.ramp.rows, (row, index, less) => ({ ...row, task: task(index), title: titleAt(index), tokens: 80_000 + less(58_000) })) },
    overEstimate: {
      ...leaks.overEstimate,
      count: ROWS + UNLISTED,
      rows: stretch(estimates, (row, index) => ({ ...row, task: `${key}-${1_000 + index}`, title: titleAt(index), ratio: Math.round((estimates[0]!.ratio - index / 50) * 100) / 100 })),
    },
    bigModel: { ...leaks.bigModel, count: ROWS + UNLISTED, rows: stretch(leaks.bigModel.rows, (row, index, less) => ({ ...row, task: `${key}-${1_000 + index}`, title: titleAt(index), cost: less(284) / 100 })) },
    hooks: {
      ...leaks.hooks,
      rows: stretch(leaks.hooks.rows, (row, index, less) => ({ ...row, text: index % 2 === 0 ? `${row.text}\n`.repeat(12).trim() : row.text, tokens: less(640) })),
    },
    heavy: {
      ...leaks.heavy,
      rows: stretch(leaks.heavy.rows, (row, index, less) => ({ ...row, what: index % 2 === 0 ? `${row.what} ${index}` : `node scripts/report.mjs --folder ${LONG}/${index} --format json --with-everything`, avgTokens: less(34_100), maxTokens: less(61_800) })),
    },
    unused: {
      ...leaks.unused,
      count: ROWS,
      rows: stretch(leaks.unused.rows, (row, index) => ({ ...row, name: index % 2 === 0 ? `${row.name}-${index}` : `${row.name}-of-the-warehouse-reconciliation-team-${index}` })),
    },
  }
}

/** The same for what the machines tell: the files, a start of many parts, sections. */
export function manyLeaksInventory(inventory: LeaksInventory): LeaksInventory {
  const { start, instructions, bigFiles } = inventory
  return {
    ...inventory,
    instructions: {
      ...instructions,
      rows: stretch(instructions.rows, (row, index, less) => ({
        ...row,
        kind: 'project',
        name: `${index % 2 === 0 ? 'packages' : LONG}/${index}/CLAUDE.md`,
        bytes: less(instructions.bytes ?? 0),
        sections: index % 3 === 0 ? [{ title: '', bytes: less(instructions.bytes ?? 0) }] : stretch(row.sections, (section, at, smaller) => ({ title: `${section.title} ${at}`, bytes: smaller(1_200) })),
      })),
    },
    ...(start === null
      ? {}
      : { start: { ...start, parts: start.parts.map((part) => ({ ...part, items: stretch(part.items, (item, index, less) => ({ name: `${item.name}-${index}`, tokens: less(part.items[0]!.tokens) })) })) } }),
    bigFiles: {
      ...bigFiles,
      count: ROWS + UNLISTED,
      rows: stretch(bigFiles.rows, (row, index, less) => ({ ...row, path: pathAt(row.path, index), lines: 800 + less(1_500) })),
    },
  }
}
