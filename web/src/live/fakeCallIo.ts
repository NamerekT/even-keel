import type { CallIo, CallIoQuery } from '../../../src/sessions/callIo.js'

const ROOT = 'C:\\repos\\example-project'

const ORDER_LINES = [
  'export function chainOrder(tasks: Task[]): Task[] {',
  '  const blockedBy = new Map<string, Set<string>>()',
  '  for (const task of tasks) blockedBy.set(task.id, new Set(task.blocks))',
  '  const order: Task[] = []',
  '  const seen = new Set<string>()',
  '  const visit = (task: Task, path: string[]) => {',
  '    if (seen.has(task.id)) return',
  '    if (path.includes(task.id)) throw new ChainCycle([...path, task.id])',
  '    for (const id of blockedBy.get(task.id) ?? []) {',
  '      const blocker = tasks.find((each) => each.id === id)',
  '      if (blocker !== undefined) visit(blocker, [...path, task.id])',
  '    }',
  '    seen.add(task.id)',
  '    order.push(task)',
  '  }',
  '  for (const task of tasks) visit(task, [])',
  '  return order',
]

const TEST_RUN = [
  ' RUN  v5.2.0 C:/repos/example-project',
  '',
  ...Array.from({ length: 400 }, (_, index) => ` ✓ src/chain/case-${String(index + 1).padStart(3, '0')}.test.ts > chainOrder > keeps case ${index + 1} in order ${(index % 7) + 2}ms`),
  '',
  ' Test Files  12 passed (12)',
  '      Tests  412 passed (412)',
  '   Start at  13:52:07',
  '   Duration  4.87s (transform 1.12s, setup 0.31s, tests 3.21s)',
]

const DESCRIPTION = [
  '## Зачем',
  '',
  'Цикл в связях `blocks` сейчас роняет сервер: сортировка уходит в бесконечную рекурсию.',
  '',
  '## Решение',
  '',
  '- цикл ловится до сортировки, его задачи остаются вне порядка;',
  '- над цепочкой ошибка с задачами цикла и кнопкой «Открыть»;',
  '- остальные задачи цепочки идут своим порядком.',
  '',
  '## Проверка',
  '',
  'Тест на цикл из трёх задач и на задачу, заблокированную дважды.',
].join('\n')

/** The tail a fake answer keeps unless all is asked for, so "Show all" has something to show. */
const FAKE_TAIL = 60

/** `/api/sessions/<id>/calls/<tool>` of the fake feed's calls (`fakeCalls`); `null` — the fake keeps none. */
export function fakeCallIo(tool: string, query: CallIoQuery): CallIo | null {
  const io = FAKE_IO[tool]
  if (io === undefined) return null
  if (query.all === true || io.output === undefined) return io
  const lines = io.output.split('\n')
  if (lines.length <= FAKE_TAIL) return io
  if (query.start === true) return { ...io, output: lines.slice(0, FAKE_TAIL).join('\n'), outputSize: io.output.length, outputStart: true }
  return { ...io, output: lines.slice(-FAKE_TAIL).join('\n'), outputSize: io.output.length }
}

const FAKE_IO: Record<string, CallIo> = {
  toolu_fake_c1: {
    input: { file_path: `${ROOT}\\src\\chain\\order.ts`, offset: 30, limit: 17 },
    output: ORDER_LINES.map((line, index) => `${String(30 + index).padStart(6)}→${line}`).join('\n'),
  },
  toolu_fake_c2: {
    input: { pattern: 'blockedBy|blocks', path: `${ROOT}\\src`, output_mode: 'content', '-n': true },
    output: [
      `${ROOT}\\src\\chain\\order.ts:31:  const blockedBy = new Map<string, Set<string>>()`,
      `${ROOT}\\src\\chain\\order.ts:38:    for (const id of blockedBy.get(task.id) ?? []) {`,
      `${ROOT}\\src\\tracker\\links.ts:12:export const BLOCKS = 'blocks'`,
      `${ROOT}\\src\\state.ts:204:  blocks: string[]`,
    ].join('\n'),
  },
  toolu_fake_c3: {
    input: {
      file_path: `${ROOT}\\src\\chain\\order.test.ts`,
      old_string: "describe('chainOrder', () => {",
      new_string: [
        "describe('chainOrder', () => {",
        "  it('stops on a cycle', () => {",
        "    const tasks = [task('ABC-5', ['ABC-7']), task('ABC-7', ['ABC-9']), task('ABC-9', ['ABC-5'])]",
        '    expect(() => chainOrder(tasks)).toThrow(ChainCycle)',
        '  })',
      ].join('\n'),
    },
    output: `The file ${ROOT}\\src\\chain\\order.test.ts has been updated successfully.`,
  },
  toolu_fake_c4: {
    input: { command: 'npx vitest run src/chain', description: 'Run the chain tests' },
    output: ' FAIL  src/chain/order.test.ts > chainOrder > stops on a cycle\nAssertionError: expected [Function] to throw\n\n Test Files  1 failed | 11 passed (12)\n      Tests  1 failed | 96 passed (97)',
  },
  toolu_fake_c5: {
    input: {
      file_path: `${ROOT}\\src\\chain\\order.ts`,
      old_string: '    if (seen.has(task.id)) return\n    for (const id of blockedBy.get(task.id) ?? []) {',
      new_string: '    if (seen.has(task.id)) return\n    if (path.includes(task.id)) throw new ChainCycle([...path, task.id])\n    for (const id of blockedBy.get(task.id) ?? []) {',
    },
  },
  toolu_fake_c6: {
    input: { file_path: `${ROOT}\\src\\chain\\order.ts`, old_string: '  for (const task of tasks) visit(task)', new_string: '  for (const task of tasks) visit(task, [])' },
  },
  toolu_fake_c7: {
    input: { command: 'npx vitest run src/chain && npx tsc --noEmit' },
    output: TEST_RUN.join('\n'),
  },
  toolu_fake_c8: {
    input: { file_path: `${ROOT}\\docs\\chain.md` },
    output: ['# The chain', '', 'Even Keel takes the open tasks of a project and orders them by their `blocks` links.', 'A cycle leaves its tasks out of the order.'].map((line, index) => `${String(index + 1).padStart(6)}→${line}`).join('\n'),
  },
  toolu_fake_c9: {
    input: {
      title: 'Chain: a cycle of blocks links shows over the chain',
      status: 'Backlog',
      priority: 'low',
      milestone: 'v0.5',
      relates: ['ABC-7', 'ABC-9'],
      attach: ['.temp/inbox/paste-1.png'],
      description: DESCRIPTION,
    },
    output: 'ABC-12 Chain: a cycle of blocks links shows over the chain (attached paste-1.png)',
  },
  toolu_fake_c10: {
    input: { file_path: 'C:\\Users\\example\\.claude\\skills\\coding\\SKILL.md' },
    output: ['# Coding', '', 'Working rules for any task that writes or edits code.'].map((line, index) => `${String(index + 1).padStart(6)}→${line}`).join('\n'),
  },
}
