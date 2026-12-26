import type { FileLook, FilePiece, LeakFile, LeakFileQuery, LeakGrowth } from '../../../src/leaks/file-model.js'
import { fail } from '../../../src/notice/notice.js'

// The files inside the windows of `/leaks` in `dev:fake` (BTN-2523). `?stats=many` has every way a read may end among its
// big files; `?stats=silent` — the machine answers no read.

const LINES: Record<string, number> = { 'src/cart/Cart.tsx': 1_420, 'src/api/client.ts': 980, 'src/cart/legacy.ts': 2_310, 'scripts/seed.ts': 1_050 }
const DECLARED: [string, number][] = [
  ['useCartDraft', 118], ['applyDiscount', 318], ['shippingOf', 92], ['CartTable', 296], ['checkStock', 188], ['CartSummary', 104], ['totalsOf', 61], ['emptyCart', 24],
  ['restoreCartAfterAnInterruptedPaymentWithSavedCards', 58], ['cartKey', 9], ['CartIcon', 14],
]
const SECTIONS: [string, number][] = [['Stack', 24], ['Traps', 58], ['Tests', 20], ['Tasks', 15], ['Hosting', 12], ['Service', 9], ['Naming', 6]]
const RECORDS: [string, string | null, string][] = [
  ['Release checklist', 'release-checklist.md', 'the steps before a version goes out, the two that need a person among them, and why the date is never moved back'],
  ['Prices are whole cents', 'prices-in-cents.md', 'a price is a whole number of cents everywhere but on the page, an old import included'],
  ['Test shop', 'test-shop.md', 'where the test shop is and what is left changed in it'],
  ['The old import stays', null, 'the shop in the app still calls it: do not remove it'],
  ['Answers short', 'answers-short.md', 'a few lines, no tables'],
  ['Night runs', 'night-runs.md', 'only with the lamp on'],
  ['Colours', 'colours.md', 'the dark theme first'],
  ['Clock', 'clock.md', 'UTC'],
]

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

function assembled(look: FileLook, name: string, parts: { name: string; text: string[]; file?: string }[], head: string[]): LeakFile {
  const lines = [...head]
  const pieces: FilePiece[] = parts.map((part) => {
    const piece = { name: part.name, line: lines.length + 1, lines: part.text.length, bytes: bytesOf(part.text.join('\n')), ...(part.file !== undefined && { file: part.file }) }
    lines.push(...part.text, ...(look === 'code' ? [''] : []))
    return piece
  })
  const measure = look === 'code' ? 'lines' : 'bytes'
  const text = lines.join('\n')
  return { state: 'ok', look, name, bytes: bytesOf(text), lines: lines.length, measure, pieces: pieces.sort((a, b) => b[measure] - a[measure]), text, from: 1, whole: true }
}

const body = (name: string, count: number): string[] => [
  `export function ${name}(cart: Cart, code: string): Cart {`,
  ...Array.from({ length: Math.max(0, count - 2) }, (_, at) => ['  const rule = rules.find((each) => each.code === code)', "  if (rule === undefined) return { ...cart, problem: 'unknown' }", '  const lines = cart.lines.map((line) => {', '    if (!rule.kinds.includes(line.kind)) return line', '    const off = Math.round(line.price * rule.share)', '    return { ...line, price: line.price - off, off }', '  })'][at % 7]!),
  '}',
]

function code(path: string): LeakFile {
  const total = LINES[path] ?? 1_300
  const declared = DECLARED.reduce((sum, [, lines]) => sum + lines + 1, 0)
  const head = ["import { rules } from './rules.js'", "import type { Cart } from './types.js'", ...Array.from({ length: Math.max(0, total - declared - 2) }, (_, at) => (at % 40 === 39 ? '' : `// The rule ${at + 1} of the old shop.`))]
  return assembled('code', path, DECLARED.map(([name, lines]) => ({ name, text: body(name, lines) })), head)
}

const rules = (name: string): LeakFile =>
  assembled('markdown', name, SECTIONS.map(([title, count]) => ({ name: title, text: [`## ${title}`, '', ...Array.from({ length: count }, (_, at) => `- ${['The address of the test bench is read from the environment, never written into a test.', 'A price is a **whole number of cents** everywhere but on the page.', 'The basket is kept for thirty days, then `npm run sweep` clears it.', 'The old import is still called by the shop in the app: do not remove it.'][at % 4]!}`), ''] })), ['# Shop', ''])

const index = (): LeakFile => assembled('index', 'MEMORY.md', RECORDS.map(([name, file, about]) => ({ name, text: [`- [${name}](${file ?? 'https://example.com'}) — ${about}`], ...(file !== null && { file }) })), [])

const SETTINGS = JSON.stringify(
  {
    env: '***',
    hooks: {
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'node scripts/lint-changed.mjs' }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node ~/.claude/hooks/context-note.mjs' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node ~/.claude/hooks/guard.mjs' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'node scripts/notify.mjs' }] }],
    },
  },
  null,
  2,
)

/** The row of `?stats=many` a path belongs to. */
const rowOf = (path: string): number => Number(/^src\/(?:.*\/)?(\d+)\//.exec(path)?.[1] ?? 0)

export function fakeLeakFile(mode: string | null, { ask }: LeakFileQuery, line: number): LeakFile {
  if (mode === 'silent') throw fail('leaks.fileSilent', { machine: 'Workstation' })
  switch (ask.kind) {
    case 'settings':
      return { state: 'ok', look: 'settings', name: 'settings.json', bytes: bytesOf(SETTINGS), lines: SETTINGS.split('\n').length, measure: 'bytes', pieces: null, text: SETTINGS, from: 1, whole: true }
    case 'memory': {
      const [name, , about] = RECORDS.find(([, file]) => file === ask.name) ?? [ask.name, null, '']
      const text = `---\nname: ${ask.name}\n---\n\n${name}: ${about}.\n\n**Why:** it was asked twice.`
      return { state: 'ok', look: 'markdown', name: ask.name, bytes: bytesOf(text), lines: 7, measure: 'bytes', pieces: null, text, from: 1, whole: true }
    }
    case 'instructions':
      return ask.level === 'memory' ? index() : rules(ask.name)
    case 'start':
      return ask.path.endsWith('MEMORY.md') ? index() : rules('CLAUDE.md')
    case 'code':
      break
  }
  const file = code(ask.path)
  if (file.state !== 'ok') return file
  switch (rowOf(ask.path)) {
    case 1:
      throw fail('leaks.fileSilent', { machine: 'Workstation' })
    case 2:
      return { state: 'gone' }
    case 3:
      return { ...file, pieces: null }
    case 4:
      return { state: 'binary', bytes: 48_200 }
    case 5: {
      const from = Math.max(1, line - 20)
      return { ...file, text: file.text.split('\n').slice(from - 1, from + 399).join('\n'), from, whole: false }
    }
    default:
      return file
  }
}

export function fakeLeakGrowth(mode: string | null, { ask }: LeakFileQuery, key: string): LeakGrowth {
  if (mode === 'silent') throw fail('leaks.fileSilent', { machine: 'Workstation' })
  if (ask.kind === 'memory' || (ask.kind === 'instructions' && ask.level !== 'project') || (ask.kind === 'settings' && ask.level === 'user')) return { state: 'untracked' }
  if (ask.kind === 'start' && !ask.path.startsWith('D:')) return { state: 'untracked' }
  const by = (task: string | null, title: string, lines: number, commit = 'a1b2c3d') => ({ task: task === null ? null : `${key}-${task}`, title, commit, lines, bytes: Math.round(lines * 7.5) })
  if (ask.kind === 'code') {
    if (ask.path === 'src/cart/legacy.ts') return { state: 'ok', net: { lines: -40, bytes: -1_300 }, by: [] }
    if (rowOf(ask.path) === 6) throw fail('request.noAnswer', {})
    if (ask.path === 'src/api/client.ts') return { state: 'ok', net: { lines: 96, bytes: 2_900 }, by: [by(null, 'Client: retries of a payment', 71, '9f8e7d6'), by('6', 'Project page', 25)] }
  }
  return {
    state: 'ok',
    net: { lines: 412, bytes: 3_100 },
    by: [by('4', 'Discount codes in the cart, a long title that does not fit its line and is cut at the end', 247), by('6', 'Order history on the phone', 103), by('1', 'Stock is checked before payment', 62)],
  }
}
