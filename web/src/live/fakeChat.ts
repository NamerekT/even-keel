import { fail } from '../../../src/notice/notice.js'
import type { Ask } from '../../../src/sessions/ask.js'
import type { Mail, SessionMail } from '../../../src/sessions/mail.js'
import { checkOf, type Check } from '../../../src/sessions/checks.js'
import { permissionAsk } from '../../../src/sessions/permission.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { EvenKeelState } from '../../../src/state.js'
import { picture } from './fakeCards.js'
import { FAKE_GONE } from './fakeGone.js'

/** The question ABC-5 waits on in `?chain=ask`: a single choice with previews on all options but one, and a multi-select. */
export const FAKE_ASK: Ask = {
  id: 'toolu_fake_open',
  questions: [
    {
      question: 'Как показывать цикл в цепочке?',
      header: 'Цикл',
      multiSelect: false,
      options: [
        {
          label: 'Ошибкой над цепочкой (Recommended)',
          description: 'Цепочка встаёт, ошибка называет задачи цикла.',
          preview: 'ABC-3 → ABC-5 → ABC-3\n\n  ✕ chain stopped: cycle\n    ABC-3 blocks ABC-5\n    ABC-5 blocks ABC-3',
        },
        {
          label: 'Пропускать задачи цикла',
          description: 'Цепочка идёт дальше, задачи цикла уходят в пропущенные.',
          preview: 'ABC-1 ✓\nABC-2 ✓\nABC-3 ⤼ skipped (cycle)\nABC-5 ⤼ skipped (cycle)\nABC-6 …',
        },
        // Without a preview: chosen, it shows none (BTN-1962).
        { label: 'Решу позже', description: 'Пока ничего не менять.' },
      ],
    },
    {
      question: 'Какие проверки добавить?',
      header: 'Проверки',
      multiSelect: true,
      options: [
        { label: 'Тест порядка', description: 'order.test.ts: цикл из двух и из трёх задач.' },
        { label: 'Тест страницы', description: 'Ошибка цикла видна над цепочкой.' },
        { label: 'Живая проверка', description: 'Два связанных blocks в трекере.' },
      ],
    },
  ],
}

const LONG_QUESTION = [
  'The chain found a cycle between ABC-3 and ABC-5 while building the order from the tracker\'s blocks relations.',
  'ABC-3 says it blocks ABC-5 because the order table needs the new column first, and ABC-5 says it blocks ABC-3',
  'because the column is named in the migration ABC-5 writes. Neither task has started yet, both are in Todo,',
  'and the chain has stopped on the first of them. Stopping keeps the order honest, but it leaves the chain idle',
  'until someone edits the tracker; skipping lets the rest of the chain go on, but the two tasks would wait',
  'unnoticed until the end. A third way is to break the cycle at the task with the later number and warn about it',
  'in the chain banner, which keeps the chain running and still says what happened. Which of these should the',
  'chain do by default, given that the user usually reads the page from a phone and answers later in the day?',
].join(' ')

/** A tool call waiting for approval (BTN-1769): `?chain=ask&ask=permission` and the first chat of `?chats=permission`. */
export const FAKE_PERMISSION: Ask = permissionAsk(
  'toolu_fake_permission',
  'Bash',
  { command: 'cp release/notes.md docs/changelog.md && rm release/notes.md', description: 'Move the release notes into the changelog' },
  'en',
)

/** `?chain=ask&ask=long|single|permission`: a question of ~900 characters before the short second one, the first question alone, or a tool call to approve. */
export function fakeAsk(mode: string | null): Ask {
  if (mode === 'permission') return FAKE_PERMISSION
  if (mode === 'single') return { ...FAKE_ASK, questions: FAKE_ASK.questions.slice(0, 1) }
  if (mode !== 'long') return FAKE_ASK
  const [first, second] = FAKE_ASK.questions as [Ask['questions'][number], Ask['questions'][number]]
  const third = { label: 'Break it at the later task', description: 'The chain goes on and the banner names the link it dropped.' }
  return { ...FAKE_ASK, questions: [{ ...first, question: LONG_QUESTION, options: [...first.options.slice(0, 2).map(({ label, description }) => ({ label, description })), third] }, second] }
}

/** The same question as the job file gives it in `?chain=unsaved`, the transcript not having the call yet: no headers, previews or multi-select. */
export const FAKE_UNSAVED_ASK: Ask = {
  id: 'job:fake:open',
  unsaved: true,
  questions: FAKE_ASK.questions.map(({ question, options }) => ({
    question,
    header: '',
    multiSelect: false,
    options: options.map(({ label, description }) => ({ label, description })),
  })),
}

const PAST_ASK: Ask = {
  id: 'toolu_fake_past',
  questions: [
    {
      question: 'Где хранить порядок?',
      header: 'Порядок',
      multiSelect: false,
      options: [
        { label: 'В трекере', description: 'Связи blocks.' },
        { label: 'В Even Keel', description: 'state/chain.json.' },
      ],
    },
  ],
}

/** A question of the fake transcript answered a while ago. */
export function fakePastAsk(at: (minutes: number) => string): FeedLine[] {
  const question = PAST_ASK.questions[0]!.question
  return [
    { at: at(36), kind: 'tool', text: `AskUserQuestion ${question}`, ask: PAST_ASK },
    {
      at: at(34),
      kind: 'answer',
      text: 'Связи уже заведены, бери их.',
      answers: { ask: PAST_ASK.id, answers: { [question]: 'В трекере' } },
      files: ['C:\\repos\\example-project\\.temp\\inbox\\order.png'],
    },
  ]
}

/**
 * The picture of the past answer read again, two screenshots read in one turn and a browser shot: tool lines first,
 * then the image lines of their results. The read of the sent picture is the answer's frame, not one of its own.
 */
export function fakeShots(at: (minutes: number) => string): FeedLine[] {
  return [
    { at: at(25), kind: 'tool', text: 'Read .temp/inbox/order.png', tool: 'toolu_fake_order', name: 'Read', subject: `${ROOT}\\.temp\\inbox\\order.png` },
    { at: at(25), kind: 'image', text: 'order.png', tool: 'toolu_fake_order', images: 1 },
    { at: at(25), kind: 'tool', text: 'Read .temp/shots/chain-dark.png', tool: 'toolu_fake_dark', name: 'Read', subject: `${ROOT}\\.temp\\shots\\chain-dark.png` },
    { at: at(25), kind: 'tool', text: 'Read .temp/shots/chain-light.png', tool: 'toolu_fake_light', name: 'Read', subject: `${ROOT}\\.temp\\shots\\chain-light.png` },
    { at: at(25), kind: 'image', text: 'chain-dark.png', tool: 'toolu_fake_dark', images: 1 },
    { at: at(25), kind: 'image', text: 'chain-light.png', tool: 'toolu_fake_light', images: 1 },
    { at: at(24), kind: 'tool', text: 'playwright browser_take_screenshot', tool: 'toolu_fake_browser', name: 'mcp__playwright__browser_take_screenshot' },
    { at: at(24), kind: 'image', text: '', tool: 'toolu_fake_browser', images: 1 },
  ]
}

const ROOT = 'C:\\repos\\example-project'

/** The fake session's working folder: the feed's paths inside it read relative to it (BTN-2079). */
export const FAKE_WORKDIR = ROOT

/**
 * A long run of calls between two texts, one of them failed: the group line of the chat and what it opens into. Each call
 * opens into its arguments and output (`fakeCallIo`).
 */
export function fakeCalls(at: (minutes: number) => string): FeedLine[] {
  const call = (id: string, name: string, text: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: at(12), kind: 'tool', text, tool: id, name, ...extra })
  return [
    { at: at(13), kind: 'text', text: 'Ловлю цикл в `chainOrder` до сортировки: тест, правка, прогон.' },
    call('toolu_fake_c1', 'Read', 'Read src/chain/order.ts', { subject: `${ROOT}\\src\\chain\\order.ts`, range: { from: 30, to: 46 } }),
    call('toolu_fake_c2', 'Grep', 'Grep blockedBy', { subject: 'blockedBy|blocks', scope: `${ROOT}\\src`, hits: { files: 3, matches: 4 }, took: 1_200 }),
    call('toolu_fake_c3', 'Edit', 'Edit src/chain/order.test.ts', { subject: `${ROOT}\\src\\chain\\order.test.ts`, added: 21, removed: 0, took: 300 }),
    call('toolu_fake_c4', 'Bash', 'Bash Run the chain tests', { subject: 'Run the chain tests', detail: 'npx vitest run src/chain', took: 4_000 }),
    { at: at(12), kind: 'failed', text: 'Exit code 1\n FAIL  src/chain/order.test.ts > chainOrder > stops on a cycle\nAssertionError: expected [Function] to throw', tool: 'toolu_fake_c4' },
    call('toolu_fake_c5', 'Edit', 'Edit src/chain/order.ts', { subject: `${ROOT}\\src\\chain\\order.ts`, added: 8, removed: 3 }),
    call('toolu_fake_c6', 'Edit', 'Edit src/chain/order.ts', { subject: `${ROOT}\\src\\chain\\order.ts`, added: 2, removed: 1 }),
    // Commands that changed files (BTN-2593): one with the CLI's lines, one with many long paths and no lines told.
    call('toolu_fake_c11', 'Bash', 'Bash Rename the cycle error', { subject: 'Rename the cycle error', detail: "sed -i 's/CycleError/OrderCycleError/' src/chain/order.ts", edit: { files: [`${ROOT}\\src\\chain\\order.ts`], more: 0, added: 3, removed: 3 } }),
    call('toolu_fake_c12', 'Bash', 'Bash Rewrite the imports', { subject: 'Rewrite the imports of the chain', detail: 'node scripts/rewrite-imports.mjs', edit: { files: [`${ROOT}\\src\\chain\\dependencies\\blockedByRelationsOfTheMilestone.ts`, `${ROOT}\\src\\chain\\slots.ts`, `${ROOT}\\src\\chain\\cleanup.ts`], more: 4, added: 0, removed: 0 } }),
    // Over twice its usual 40 s (`FAKE_USUAL`): its time is yellow (BTN-1303).
    call('toolu_fake_c7', 'Bash', 'Bash npx vitest run src/chain && npx tsc --noEmit', { detail: 'npx vitest run src/chain && npx tsc --noEmit', took: 95_000 }),
    { at: at(12), kind: 'failed', text: 'Exit code -1\nnpx vitest run src/chain', tool: 'toolu_fake_c7', interrupted: true },
    { at: at(11), kind: 'text', text: 'Тесты зелёные. Цикл теперь — ошибка над цепочкой с задачами цикла.' },
    call('toolu_fake_c8', 'Read', 'Read docs/chain.md', { subject: `${ROOT}\\docs\\chain.md` }),
    call('toolu_fake_c9', 'mcp__plugin_tasks_tasks__tasks_create', 'plugin_tasks_tasks tasks_create', { took: 2_000 }),
    call('toolu_fake_c10', 'Read', 'Read SKILL.md', { subject: 'C:\\Users\\example\\.claude\\skills\\coding\\SKILL.md' }),
  ]
}

/** The usual seconds of the fake feed's commands, `/api/project/usual` (BTN-1303). */
export const FAKE_USUAL: Record<string, number> = { 'npx vitest run src/chain': 40, 'npx vitest run src/chain && npx tsc --noEmit': 40, 'npx tsc --noEmit': 20, 'npm run build': 30, 'npm run test:e2e -- --reporter=dot': 340 }

/** The fake project's `package.json` scripts the checks of its feed are told by (BTN-1304). */
const FAKE_SCRIPTS: Record<string, string> = { lint: 'eslint .', build: 'tsc -p . && vite build', test: 'vitest run' }

/** `/api/project/checks`: the fake feed's commands told by the real rules; `?checks=none` — none is a check. */
export function fakeChecks(body: Record<string, unknown>, mode: string | null): Record<string, Check> {
  if (mode === 'none') return {}
  const commands = Array.isArray(body.commands) ? body.commands.filter((each): each is string => typeof each === 'string') : []
  return Object.fromEntries(commands.flatMap((command) => {
    const check = checkOf(command, { checks: [], scripts: FAKE_SCRIPTS })
    return check === null ? [] : [[command, check]]
  }))
}

/** `?checks=script`: a call that edits a file, serves it and runs the types and the tests in between, and a run of many files (BTN-2506). */
export function fakeCheckScript(at: (minutes: number) => string): FeedLine[] {
  const call = (id: string, minutes: number, detail: string, took: number, tail: string): FeedLine =>
    ({ at: at(minutes), kind: 'tool', text: `Bash ${detail}`, tool: id, name: 'Bash', detail, took, ended: { failed: false, tail } })
  const page = Array.from({ length: 12 }, (_, index) => `<button id="b${index}" onclick="this.style.padding='${index}px'">Change it</button>`).join('\n')
  const files = ['order', 'chains', 'slots', 'cleanup', 'handoff', 'limits', 'queue', 'answers'].map((name) => `src/chain/${name}.test.ts`).join(' ')
  return [
    call('toolu_fake_s2', 2.4, `cat > .temp/inline.html <<'E'\n<!doctype html><title>inline</title>\n${page}\nE\nnode -e "serve('.temp/inline.html')" & (sleep 1; npx tsc --noEmit -p . 2>&1 | tail -5); npx tsc --noEmit -p web > .temp/tc.log 2>&1; npx vitest run src/chain 2>&1 | tail -15; tail -5 .temp/tc.log; ls -la docs/browser/mirror.md`, 47_000, ' Test Files  12 passed (12)\n      Tests  97 passed (97)'),
    call('toolu_fake_s1', 1.1, `npx vitest run ${files} 2>&1 | tail -15`, 21_000, ' Test Files  8 passed (8)\n      Tests  64 passed (64)'),
  ]
}

/** `?checks=mixed`: at the feed's end, a lint, the types and a build that passed, then the tests failing again. */
export function fakeCheckCalls(at: (minutes: number) => string): FeedLine[] {
  const call = (id: string, minutes: number, detail: string, took: number, failed: boolean, tail: string): FeedLine =>
    ({ at: at(minutes), kind: 'tool', text: `Bash ${detail}`, tool: id, name: 'Bash', detail, took, ended: { failed, tail } })
  return [
    { at: at(2.6), kind: 'text', text: 'Прогоняю линт, типы и сборку перед слиянием.' },
    call('toolu_fake_k1', 2.5, 'npm run lint', 6_200, false, '> lint\n> eslint .\n'),
    call('toolu_fake_k2', 2.4, 'npx tsc --noEmit', 17_800, false, ''),
    call('toolu_fake_k3', 2.1, 'npm run build', 41_000, false, '> build\n> tsc -p . && vite build\n\nvite v7.1.0 building for production...\n✓ 412 modules transformed.\ndist/index.html   0.61 kB\n✓ built in 38.20s'),
    call('toolu_fake_k4', 1.3, 'npx vitest run src/chain', 33_400, true,
      ' FAIL  src/chain/order.test.ts > chainOrder > keeps the order of a task blocked twice\nAssertionError: expected [ \'ABC-7\', \'ABC-5\' ] to deeply equal [ \'ABC-5\', \'ABC-7\' ]\n ❯ src/chain/order.test.ts:58:22\n\n Test Files  1 failed | 11 passed (12)\n      Tests  1 failed | 96 passed (97)\n   Duration  33.10s'),
    { at: at(0.7), kind: 'failed', text: 'Exit code 1', tool: 'toolu_fake_k4' },
  ]
}

/** `?took=running`: the turn's command still running at the feed's end, as the turn line names it; begun inside the turn (`turnStartedAt`). */
export function fakeRunningCall(at: (minutes: number) => string): FeedLine[] {
  return [{ at: at(0.2), kind: 'tool', text: 'Bash npx vitest run src/chain', tool: 'toolu_fake_running', name: 'Bash', subject: 'Run the chain tests', detail: 'npx vitest run src/chain' }]
}

/** The calls of `fakeManyShots` whose screenshot left with a cleaned-up worktree. */
const GONE = 'toolu_fake_gone_'
const STEP = 'toolu_fake_step_'
const STEP_TONES = [
  ['#1c1c1a', '#2f5fd0'],
  ['#f4f3ef', '#1baf7a'],
  ['#24304a', '#eb6834'],
  ['#3a2a4a', '#e0b23c'],
] as const

/**
 * `?shots=many|gone`: a design check that read 18 screenshots among 22 files and ran 10 commands, one folded group (BTN-1103).
 * With `gone` its worktree is cleaned up: the first five screenshots do not load, and a later group of two loads none.
 */
export function fakeManyShots(at: (minutes: number) => string, gone: boolean): FeedLine[] {
  const call = (tool: string, name: string, text: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: at(24), kind: 'tool', text, tool, name, ...extra })
  const shot = (tool: string, index: number): FeedLine[] => {
    const file = `project-add-step-${index + 1}.png`
    return [call(tool, 'Read', `Read .temp/shot/${file}`, { subject: `${ROOT}\\.temp\\shot\\${file}` }), { at: at(24), kind: 'image', text: file, tool, images: 1 }]
  }
  const read = (path: string) => call(`toolu_fake_m_${path}`, 'Read', `Read ${path}`, { subject: `${ROOT}\\${path.replaceAll('/', '\\')}` })
  const run = (index: number) => call(`toolu_fake_m_run${index}`, 'Bash', `Bash Shoot the wizard step ${index + 1}`, { subject: `Shoot the wizard step ${index + 1}`, detail: `npm run shot -- '/projects/add?step=${index + 1}'` })
  return [
    { at: at(24), kind: 'text', text: 'Делаю дизайн-проверку шага «Репозиторий» в мастере: снял 18 состояний поля, теперь просматриваю снимки.' },
    call('toolu_fake_m_edit', 'Edit', 'Edit web/src/pages/ProjectAdd.tsx', { subject: `${ROOT}\\web\\src\\pages\\ProjectAdd.tsx`, added: 23, removed: 0 }),
    ...['web/src/pages/ProjectAdd.tsx', 'web/src/pages/projectAdd.css', 'docs/design.md', 'docs/web/screenshots.md'].map(read),
    ...Array.from({ length: 18 }, (_, index) => shot(`${gone && index < 5 ? GONE : STEP}${index}`, index)).flat(),
    ...Array.from({ length: 10 }, (_, index) => run(index)),
    ...(gone ? [{ at: at(24), kind: 'text', text: 'Сверяю два первых снимка ещё раз.' } as FeedLine, ...shot(`${GONE}a`, 0), ...shot(`${GONE}b`, 1)] : []),
  ]
}

const SHOTS: Record<string, string> = {
  toolu_fake_dark: picture(1280, 720, '#1c1c1a', '#2f5fd0', 'dark'),
  toolu_fake_light: picture(1280, 720, '#f4f3ef', '#1baf7a', 'light'),
  toolu_fake_browser: picture(390, 844, '#6b4fd0', '#eb6834', 'browser'),
  toolu_fake_order: fakeSentFileUrl('order.png'),
}

export function fakeImageUrl(tool: string, index: number): string {
  if (tool.startsWith(GONE)) return 'data:image/png;base64,AAAA'
  if (tool.startsWith(STEP)) {
    const step = Number(tool.slice(STEP.length))
    const [background, accent] = STEP_TONES[step % STEP_TONES.length]!
    return picture(1280, 800, background, accent, `step ${step + 1}`)
  }
  return SHOTS[tool] ?? picture(640, 480, '#d2443a', '#1c1c1a', `${tool} ${index}`)
}

export function fakeSentFileUrl(name: string): string {
  if (/\.(log|txt)$/.test(name)) return textUrl(FAKE_LOG)
  if (name === 'Makefile') return textUrl('build:\n\tnpm run build\n\ntest: build\n\tnpm test\n')
  if (/\.(xlsx|7z|zip)$/.test(name)) return EMPTY_ZIP
  return picture(800, 600, '#2a78d6', '#1baf7a', name)
}

const textUrl = (text: string, type = 'text/plain') => `data:${type};charset=utf-8,${encodeURIComponent(text)}`
const EMPTY_ZIP = 'data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA=='

const FAKE_LOG = [
  '> example-project@1.4.0 build',
  '> tsc -p tsconfig.json && vite build',
  '',
  ...Array.from({ length: 400 }, (_, index) => `09:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')} [build] module ${index + 1} of 400 transformed: src/chain/step-${index + 1}.ts, no warnings, taken from the cache of the last run`),
].join('\n')

const SHARED_CODE = [
  "import type { Task } from './task.js'",
  '',
  '/** The order of the chain: a task goes after every task that blocks it. */',
  'export function orderOf(tasks: readonly Task[]): Task[] {',
  '  const done = new Set<string>()',
  '  return tasks.toSorted((a, b) => a.rank - b.rank).filter((task) => task.blockedBy.every((id) => done.has(id)) && done.add(task.id))',
  '}',
  '',
  ...Array.from({ length: 120 }, (_, index) => `export const step${index + 1} = (order: Task[]) => order.at(${index})`),
].join('\n')

const SHARED_PAGE = `<!doctype html><meta charset="utf-8"><title>Отчёт</title>
<style>body{margin:0;font:16px system-ui;background:#f4f3ef;color:#1c1c1a}header{padding:48px;background:#2a78d6;color:#fff}h1{margin:0;font-size:44px}main{display:flex;flex-wrap:wrap;gap:24px;padding:48px}section{flex:1;min-width:160px;padding:24px;border-radius:12px;background:#fff}b{font-size:40px}</style>
<header><h1>Отчёт о прогоне</h1></header><main><section><b>128</b><p>сценариев</p></section><section><b>3</b><p>упали</p></section><section><b id="n">0</b><p>нажатий</p><button>Нажми</button></section></main><img src="chart.png" alt="chart.png" style="margin:0 48px">
<script>let n=0;document.querySelector('button').onclick=()=>{document.querySelector('#n').textContent=++n}</script>`

/** The files of `fakeShare` the page shows by their text, by their place in it. */
const SHARED_TEXTS: Record<number, string> = {
  6: textUrl(SHARED_PAGE),
  7: textUrl(SHARED_CODE),
  8: textUrl(JSON.stringify({ name: 'example-project', version: '1.4.0', scripts: { build: 'vite build', test: 'vitest' } }, null, 2)),
  9: textUrl('Прогон 23 декабря\n\nВсе сценарии цепочки прошли, кроме трёх.\nУпавшие: порядок после отмены, пауза ночью, повтор вопроса.'),
  10: EMPTY_ZIP,
}

const SHARED_AUDIT = [
  '# Опись ошибок',
  '',
  '| Место | Сейчас | Станет |',
  '| --- | --- | --- |',
  '| `config.unknownProject` | путь конфига | название проекта и кнопка |',
  '| `ci.noToken` | имя переменной | «Добавьте токен» и переход к ключам |',
  '',
  '## Сценарии',
  '',
  ...Array.from({ length: 20 }, (_, index) => `${index + 1}. Сценарий проверки номер ${index + 1}: открыть страницу, вызвать ошибку, прочитать текст.`),
].join('\n')

/** Two seconds of a square sliding over a blue field (320×200, VP9), inline so the chat needs no network. */
const SHARED_VIDEO =
  'data:video/webm;base64,' +
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAALpEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEzTbuMU6uEHFO7a1OsggLT7AEAAAAAAABZ' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4x' +
  'MDJXQYxMYXZmNjMuMS4xMDJEiYhAn0AAAAAAABZUrmvYrgEAAAAAAABP14EBc8WInWGGSjyPPPCcgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QL68IA4JGwggFAuoHImoECVbCEVbmBAVXugQDsAQAAAAAAAAIA' +
  'ABJUw2f+c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2My4xLjEwMnNz2WPAi2PFiJ1hhko8jzzwZ8ikRaOHRU5DT0RFUkSHl0xhdmM2My4xLjEwMiBsaWJ2cHgtdnA5Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDow' +
  'Mi4wMDAwMDAwMDAAH0O2dUEX54EAo7CBAACAgkmDQgAT8Ax2ADgkHBj2AACAYfYgaB17QAAS6/AAEDeH6TVgH+ggZDzSygCjmIEAyACGAECSHABZAAAEJqwAAF6RvSIauKOXgQGQAIYAQJKcAFgAAAMgAABekb0i' +
  'Grijl4ECWACGAECSHABZAAADIAAAXpG9Ihq4o5eBAyAAhgBAkpwAVqAAAyAAAF6RvSIauKOXgQPoAIYAQJIcAFkAAAMgAABekb0iGrijl4EEsACGAECSnABYAAADIAAAXpG9Ihq4o5eBBXgAhgBAkhwAWQAAAyAA' +
  'AF6RvSIauKOXgQZAAIYAQJKcAFRgAAMgAABekb0iGrijl4EHCACGAECSHABZAAADIAAAXpG9Ihq4HFO7a5G7j7OBALeK94EB8YIBtvCBAw=='

/** A share of the session: a markdown audit, a screenshot, a video, an archive, a note and a video its cleaned-up worktree took with it, and a file of each kind the page shows by its text. */
export function fakeShare(at: (minutes: number) => string): FeedLine[] {
  const files = ['audit.md', 'chain-dark.png', 'chain-demo.webm', 'logs.zip', 'plan.md', 'before.mp4', 'report.html', 'order.ts', 'package.json', 'notes.txt', 'budget-2026.xlsx'].map((name) => `${ROOT}\\.temp\\${name}`)
  return [
    {
      at: at(8),
      kind: 'tool',
      text: 'SendUserFile Опись ошибок и 20 сценариев',
      tool: 'toolu_fake_share',
      name: 'SendUserFile',
      share: { caption: 'Опись ошибок и 20 сценариев — до правок', files, folder: ROOT },
    },
    { at: at(8), kind: 'text', text: 'Опись и 20 сценариев (файл audit.md выше) — что делаем?' },
  ]
}

/** `gone` — the two of `plan.md` and `before.mp4` are ones the cleaned-up worktree took with it: their addresses answer 404; `late` — they do not answer at all. */
export function fakeSharedUrl(tool: string, index: number, last: 'here' | 'gone' | 'late' = 'gone'): string {
  if (index === 1) return SHOTS.toolu_fake_dark!
  if (index === 2 || (index === 5 && last === 'here')) return SHARED_VIDEO
  if (index === 3) return EMPTY_ZIP
  const text = SHARED_TEXTS[index]
  if (text !== undefined) return text
  if (index === 0 || last === 'here') return `data:text/markdown;charset=utf-8,${encodeURIComponent(SHARED_AUDIT)}`
  return `${last === 'gone' ? FAKE_GONE : 'http://127.0.0.1:9'}/${tool}/${index}`
}

/** `?read=late`: the first read of each session fails as one its machine did not answer; `refresh`: every read after the first. */
export function fakeLateReads(mode: string | null) {
  const failed = new Set<string>()
  return {
    fails(read: string, after: number, signal?: AbortSignal): boolean {
      if (signal?.aborted === true) return false
      if (mode === 'refresh') return after > 0
      if (mode !== 'late' || failed.has(read)) return false
      failed.add(read)
      return true
    },
  }
}

/** The tool line of the question the session waits on, at the end of the transcript; an unsaved one has none. */
export function fakeOpenAsk(open: Ask | null): FeedLine[] {
  return open === null || open.unsaved ? [] : [{ at: new Date().toISOString(), kind: 'tool', text: `AskUserQuestion ${open.questions[0]!.question}`, ask: open }]
}

/**
 * `session/answer`: the waiting session takes the reply and goes back to work; a working one that steers takes the
 * message as it is, and one whose hooks listen gets it into its mailbox, for `fakeDeliverMail` to hand over a few
 * seconds later.
 */
export function fakeAnswer(state: EvenKeelState, body: Record<string, unknown>): EvenKeelState {
  const task = String(body.task)
  const view = state.sessions.find((each) => each.task === task && each.sessionId === body.sessionId)
  if (view === undefined || (view.ask?.id ?? null) !== body.ask) throw fail('answer.moved', { task })
  const box = state.mailbox[view.sessionId]
  if (view.lamp === 'working' && box?.steers === true && body.ask === null) return state
  if (view.lamp === 'working' && box?.listens === true && body.ask === null) {
    const mail = fakeMail(task, view.sessionId, Date.now(), String(body.text), 'waiting')
    mail.files = (body.files as { name: string }[] | undefined)?.map(file => file.name) ?? []
    return { ...state, mailbox: { ...state.mailbox, [view.sessionId]: { ...box, mail: [...box.mail, mail] } } }
  }
  if (view.lamp === 'working') throw fail('answer.busy', { task })
  const project = String(body.project)
  const chain = state.chain.active.find((each) => each.project === project)
  if (chain !== undefined && chain.current?.task !== task) return keepAnswer(state, project, task, String(body.text))
  const working = { ...view, lamp: 'working' as const, starting: true as const, asking: false, ask: null, waitingFor: null, apiError: null, apiErrorKind: null }
  const dismissed = withMail(state, view.sessionId, (each) => (each.fate === 'returned' ? { ...each, fate: 'dismissed' } : each))
  const active = dismissed.chain.active.map((chain) => {
    if (chain.current?.sessionId !== view.sessionId) return chain
    const { limit: _limit, ...current } = chain.current
    return { ...chain, current }
  })
  return { ...dismissed, chain: { ...dismissed.chain, active }, sessions: state.sessions.map((each) => (each === view ? working : each)) }
}

/** The chain runs another task: the answer is kept for this one's turn, which takes its skip off (BTN-2187). */
function keepAnswer(state: EvenKeelState, project: string, task: string, text: string): EvenKeelState {
  const { [project]: skipped = [], ...rest } = state.chain.skipped
  const left = skipped.filter((id) => id !== task)
  const kept = state.chain.answers?.[project]
  const whole = [kept?.[task]?.text, text].filter((each) => each !== undefined && each !== '').join('\n\n')
  const answers = { ...state.chain.answers, [project]: { ...kept, [task]: { at: new Date().toISOString(), text: whole } } }
  return { ...state, chain: { ...state.chain, skipped: left.length === 0 ? rest : { ...rest, [project]: left }, answers } }
}

/** The fake hook: every message that waits is taken after a tool call. */
export function fakeDeliverMail(state: EvenKeelState, returned = false): EvenKeelState {
  const settledAt = new Date().toISOString()
  return Object.keys(state.mailbox).reduce(
    (now, sessionId) => withMail(now, sessionId, each => {
      if (each.fate !== 'waiting') return each
      return returned ? { ...each, fate: 'returned', reason: 'asked', settledAt } : { ...each, fate: 'delivered', event: 'PostToolUse', settledAt }
    }),
    state,
  )
}

/** `session/mail/dismiss`: the returned messages leave the chat. */
export function fakeDismissMail(state: EvenKeelState, sessionId: string): EvenKeelState {
  return withMail(state, sessionId, (each) => (each.fate === 'returned' ? { ...each, fate: 'dismissed' } : each))
}

/**
 * `?chain=mail`: the working session of ABC-5 listens, one message was delivered, one waits for the hook with a picture, one came back
 * after a question and one after the task's branch landed in main (BTN-558).
 */
export function fakeMailbox(task: string, sessionId: string, now: number, phase: string | null = null): SessionMail {
  const minutes = (count: number) => now - count * 60_000
  if (phase === 'waiting' || phase === 'delivered' || phase === 'returned') {
    const letter = fakeMail(task, sessionId, now, 'Проверь порядок задач на узком экране.', phase)
    if (phase === 'returned') letter.reason = 'asked'
    if (phase === 'delivered') letter.event = 'PostToolUse'
    return { listens: true, steers: false, mail: [letter] }
  }
  return {
    listens: true,
    steers: false,
    mail: [
      { ...fakeMail(task, sessionId, minutes(1), 'Не трогай миграции, только чтение.', 'delivered'), event: 'PostToolUse', settledAt: new Date(now).toISOString() },
      { ...fakeMail(task, sessionId, minutes(3), 'И проверь тёмную тему на узком экране — карточки там переносятся в две строки.', 'returned'), reason: 'asked' },
      { ...fakeMail(task, sessionId, minutes(2), 'И шрифт на плашках ошибок сделай поменьше.', 'returned'), reason: 'closed' },
      { ...fakeMail(task, sessionId, minutes(0.2), 'Ещё учти: порядок задач берём из blocks, не из приоритета.', 'waiting'), files: [`${ROOT}\\.temp\\inbox\\order-blocks.png`] },
    ],
  }
}

let mailIds = 100

function fakeMail(task: string, sessionId: string, at: number, text: string, fate: Mail['fate']): Mail {
  const postedAt = new Date(at).toISOString()
  return { id: mailIds++, task, sessionId, text, files: [], postedAt, fate, event: null, reason: null, settledAt: fate === 'waiting' ? null : postedAt }
}

function withMail(state: EvenKeelState, sessionId: string, change: (mail: Mail) => Mail): EvenKeelState {
  const box = state.mailbox[sessionId]
  if (box === undefined) return state
  const mail = box.mail.map(change).filter((each) => each.fate !== 'dismissed')
  return { ...state, mailbox: { ...state.mailbox, [sessionId]: { ...box, mail } } }
}
