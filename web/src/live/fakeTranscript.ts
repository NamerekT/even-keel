import type { CallIo } from '../../../src/sessions/callIo.js'
import type { Feed, FeedLine } from '../../../src/sessions/transcript.js'
import type { EvenKeelState, SessionRecord, SessionView } from '../../../src/state.js'
import { DEFAULT_SHARES, sessionThreshold, spentOf, type SessionCheckpoint } from '../../../src/stats/checkpoint.js'
import { fakeCalls, fakeManyShots, fakeOpenAsk, fakePastAsk, fakeShare, fakeShots } from './fakeChat.js'
import type { Ask } from '../../../src/sessions/ask.js'
import { ago, fakeFeed } from './fakeSessions.js'
import { USER_MESSAGE_HEAD } from '../../../src/chain/user-message.js'

/**
 * The transcript of a session a "New session with this message" started (BTN-1281): empty until its first turn, then the
 * handoff prompt ending with the user's message. `null` — the session was not started so.
 */
export function fakeHandedTranscript(state: EvenKeelState, view: SessionView): FeedLine[] | null {
  const run = state.taskSessions[view.task]?.find((each) => each.sessionId === view.sessionId)
  if (run?.cause !== 'message') return null
  if (view.contextTokens === 0) return []
  const message = state.chain.active.find((chain) => chain.current?.sessionId === view.sessionId)?.current?.message ?? 'Continue.'
  const handoff = `${view.task}\n\nThe previous session of this task is replaced: the user wrote to it after its cache went cold.\n\nHandoff note of the previous session — start from it.`
  return [
    { at: ago(0), kind: 'prompt', text: `${handoff}\n${USER_MESSAGE_HEAD.en}\n\n${message}\n` },
    { at: ago(0), kind: 'text', text: 'Читаю заметку передачи и сообщение пользователя.' },
  ]
}

/**
 * A long chat (BTN-1935): a few hundred entries of varied height — texts from a line to several paragraphs with a list
 * and code, groups of calls, replies and a compaction every hundred lines — to watch the feed's height while scrolling up.
 */
export function fakeLongTranscript(count = 600): FeedLine[] {
  const at = (index: number) => new Date(Date.now() - (count - index) * 30_000).toISOString()
  const paragraph = 'Разбираю, что делает этот участок и почему лента меняет высоту при прокрутке. '
  return Array.from({ length: count }, (_, index): FeedLine => {
    if (index % 100 === 99) return { at: at(index), kind: 'compact', text: '', saved: 120_000 }
    if (index % 25 === 0) return { at: at(index), kind: 'prompt', text: `Сообщение ${index}: ${paragraph.repeat(1 + (index % 3))}` }
    if (index % 3 === 1) return { at: at(index), kind: 'tool', text: `Read src/part-${index}.ts`, tool: `call-${index}`, name: 'Read', subject: `src/part-${index}.ts` }
    const size = (index * 7) % 6
    const list = size > 2 ? '\n\n- первый пункт;\n- второй пункт;\n- третий пункт.' : ''
    const code = size === 5 ? '\n\n```ts\nconst feed = entries.filter((entry) => entry.kind !== "gap")\nreturn feed.length\n```' : ''
    return { at: at(index), kind: 'text', text: `${index}. ${paragraph.repeat(1 + size * 2)}${list}${code}` }
  })
}

const PEER_MESSAGE = [
  'The order of the chain is on `dev` now, take it before you go on.',
  '**What changed for you**',
  '- `chainOrder` returns the tasks of a cycle apart, in `left`;\n- the page reads the order once per pass;\n- the old order setting is gone.',
  '```ts\nconst { order, left } = chainOrder(tasks)\n```',
  'Write back when your branch has it, I hold the release until then.',
].join('\n\n')

/** Messages between sessions (BTN-2216): one that came, an answer, one that was not sent, unnamed ones, the notices of a turn's end and a long name. */
function fakePeers(at: (minutes: number) => string): FeedLine[] {
  return [
    { at: at(17), kind: 'peer', text: PEER_MESSAGE, peer: { way: 'from', name: 'Chain order' } },
    { at: at(17), kind: 'text', text: 'Подтягиваю порядок цепочки и отвечаю той сессии.' },
    { at: at(17), kind: 'tool', tool: 'peer-1', name: 'SendMessage', text: 'SendMessage Taken', peer: { way: 'to', name: 'Chain order', message: 'Taken, the tests pass on my branch.\n\nRelease when you are ready.' } },
    { at: at(16.9), kind: 'tool', tool: 'peer-2', name: 'SendMessage', text: 'SendMessage Is the page free?', peer: { way: 'to', message: 'Is the page free?' } },
    { at: at(16.9), kind: 'failed', tool: 'peer-2', text: 'No session listens at this address' },
    { at: at(16.8), kind: 'peer', text: '', peer: { way: 'idle', name: 'Chain order' } },
    { at: at(16.7), kind: 'peer', text: 'Yes, it is free.', peer: { way: 'from' } },
    { at: at(16.6), kind: 'peer', text: '', peer: { way: 'idle' } },
    { at: at(16.5), kind: 'peer', text: 'The changelog is ready, read it before the release.', peer: { way: 'from', name: 'Release notes and the changelog of the next version, second pass' } },
  ]
}

export function fakeTranscript(open: Ask | null, shots: string | null): FeedLine[] {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  return [
    { at: at(40), kind: 'prompt', text: 'ABC-5\n\nWorking folder: C:\\repos\\example-project\\.claude\\worktrees\\abc-5' },
    { at: at(39), kind: 'text', text: 'Читаю описание задачи и вложения.' },
    // Keys of known tasks become buttons; a foreign prefix and a task that does not exist stay text (BTN-2027).
    { at: at(39), kind: 'text', text: 'Задача связана с ABC-7, `ABC-9` и XYZ-2 другого проекта, см. [ABC-3](https://example.com/ABC-3). QQQ-12 и ABC-99999 — не задачи.' },
    { at: at(38), kind: 'tool', text: 'Bash Run the chain tests', detail: 'npx vitest run src/chain\nnpx tsc --noEmit', name: 'Bash', subject: 'Run the chain tests' },
    ...fakePastAsk(at),
    {
      at: at(30),
      kind: 'text',
      text: 'Порядок строится топологической сортировкой.\n\n- цикл сейчас роняет сервер;\n- сначала тест на цикл, потом правка.\n\n```\nError: cycle in the chain order: ABC-5 → ABC-7 → ABC-9 → ABC-5, the tasks of the cycle are left out of the order until a blocks link is removed\n    at chainOrder (C:\\repos\\example-project\\.claude\\worktrees\\abc-5\\src\\chain\\order.ts:42:11)\n```\n\nФайл `C:\\repos\\example-project\\.claude\\worktrees\\abc-5\\src\\chain\\order.ts`.\n\n' + 'Длинное объяснение. '.repeat(40),
    },
    ...fakeShots(at),
    ...(shots === 'many' || shots === 'gone' ? fakeManyShots(at, shots === 'gone') : []),
    { at: at(22), kind: 'compact', text: '' },
    { at: at(20), kind: 'prompt', text: 'А почему цикл не ловится раньше?' },
    ...fakeCalls(at),
    ...fakeShare(at),
    ...fakePeers(at),
    ...fakeFeed(),
    ...fakeOpenAsk(open),
    ...(shots === 'sent' ? fakeSentBubbles(ago) : []),
  ]
}

/**
 * `?grow=calls`: what the live transcript's `poll`-th read after the first adds — a text, then a lone shell call with its
 * command, three reads later a second call that joins its group and two more later the first one's end; the cycle repeats
 * every eight reads. Until its end the shell call has no output (`fakeGrowingIo`).
 */
export function fakeGrowingFeed(poll: number): Pick<Feed, 'lines' | 'took'> {
  return poll % 8 === GROW_END ? { lines: [], took: { [`grow-${Math.floor(poll / 8)}-bash`]: 25_000 } } : { lines: growingLines(poll) }
}

const GROW_END = 6
const GROW_COMMAND = "git add -A src docs && git commit -q -F - <<'EOF'\n[ABC-5] Order the chain by blocks links\nEOF\ngit log --oneline -3"

/** The arguments and output of a `?grow=calls` shell call after `polls` reads; `null` — not one of them. */
export function fakeGrowingIo(tool: string, polls: number): CallIo | null {
  const cycle = /^grow-(\d+)-bash$/.exec(tool)?.[1]
  if (cycle === undefined) return null
  const ended = polls > Number(cycle) * 8 + GROW_END
  return { input: { command: GROW_COMMAND }, ...(ended ? { output: 'a1b2c3d [ABC-5] Order the chain by blocks links\nb2c3d4e Read the links once\nc3d4e5f Merge branch dev' } : {}) }
}

function growingLines(poll: number): FeedLine[] {
  const step = poll % 8
  const id = `grow-${Math.floor(poll / 8)}`
  if (step === 0) return [{ at: ago(0), kind: 'text', text: 'Commit, then merge into dev.' }]
  if (step === 1) {
    return [{ at: ago(0), kind: 'tool', tool: `${id}-bash`, name: 'Bash', subject: 'Commit the task’s work', text: 'Bash Commit the task’s work', detail: GROW_COMMAND }]
  }
  if (step === 4) return [{ at: ago(0), kind: 'tool', tool: `${id}-comment`, name: 'mcp__plugin_tasks_tasks__task_comment', text: 'plugin_tasks_tasks task_comment ABC-5' }]
  return []
}

const LONG_ANSWER = [
  'Done: the chain now takes its order from the blocks links.',
  '## What changed',
  ...Array.from({ length: 14 }, (_, index) => `${index + 1}. The order is read once per pass and kept until a link changes, so a long project no longer walks its links on every tick. The task that blocks another comes first, a task with no links keeps its place.`),
  '## Checks',
  'The type check and the unit tests pass; the e2e files of the chain pass too.',
  'One thing is left for you: the old order setting is still on the page, it does nothing now. Say if it should go.',
].join('\n\n')

/**
 * `?grow=answers` (BTN-2148): what the live transcript's `poll`-th read after the first adds — a short answer, then a
 * batch of a call, a text and a call at once, then an answer taller than the chat's view, then a call after it; the
 * cycle repeats every four reads.
 */
export function fakeGrowingAnswers(poll: number): FeedLine[] {
  const step = poll % 4
  const id = `answers-${Math.floor(poll / 4)}`
  if (step === 0) return [{ at: ago(0), kind: 'text', text: 'Reading the chain order first.' }]
  if (step === 1) {
    return [
      { at: ago(0), kind: 'tool', tool: `${id}-read`, name: 'Read', text: 'Read src/chain/order.ts' },
      { at: ago(0), kind: 'text', text: 'The order walks every link on each tick; caching it.' },
      { at: ago(0), kind: 'tool', tool: `${id}-edit`, name: 'Edit', text: 'Edit src/chain/order.ts' },
    ]
  }
  if (step === 2) return [{ at: ago(0), kind: 'text', text: LONG_ANSWER }]
  return [{ at: ago(0), kind: 'tool', tool: `${id}-test`, name: 'Bash', text: 'Bash Run the chain tests' }]
}

/** The user's messages with pictures at the chat's end (BTN-1504): a long text with four, a short one with one, a picture alone. */
function fakeSentBubbles(at: (minutes: number) => string): FeedLine[] {
  const inbox = (name: string) => `C:\\repos\\example-project\\.temp\\inbox\\${name}.png`
  const long = 'Опять пакеты не готовы, но проблема только в гите.\nНа машине не хватает имени и почты гита с хаба.\n' + 'В настройках хаба оставь возможность указать своё имя и почту: кнопка и окно с формой. '.repeat(8)
  return [
    { at: at(0.3), kind: 'prompt', text: long, files: ['settings', 'machine', 'pool', 'terminal'].map(inbox) },
    { at: at(0.2), kind: 'prompt', text: 'Вот так выглядит сейчас, рядом логи и таблица.', files: [inbox('now'), ...['build.log', 'budget-2026.xlsx', 'Makefile', 'screenshots.7z', 'logs\\'].map((name) => `C:\\repos\\example-project\\.temp\\inbox\\${name}`)] },
    { at: at(0.1), kind: 'prompt', text: '', files: [inbox('after')] },
  ]
}

export function fakeRecord(state: EvenKeelState, sessionId: string): SessionRecord | null {
  if (sessionId.endsWith('999')) return null
  const live = state.sessions.find((view) => view.sessionId === sessionId)
  const ended = Object.values(state.taskSessions).flat().find((row) => row.sessionId === sessionId)
  const agent = live?.agent ?? ended?.agent ?? 'claude'
  return {
    sessionId,
    startedAt: live?.startedAt ?? ago(400),
    agent,
    model: live?.model ?? (agent === 'codex' ? 'gpt-6.1-sol' : 'claude-opus-5-5'),
    effort: live === undefined ? 'high' : live.effort,
    lastActivityAt: live?.lastActivityAt ?? ago(250),
    contextTokens: live?.contextTokens ?? 271_000,
    contextWindow: live?.contextWindow ?? null,
    tokens: live?.tokens ?? { input: 192, output: 78_000, cacheRead: 17_400_000, cacheWrite: 243_000 },
    stage: 'test',
    feed: [...fakeFeed(), ...fakeFeed()],
    workdir: 'C:\\repos\\example-project\\.claude\\worktrees\\abc-5',
    branch: 'abc-5/chain-order',
    apiError: live?.apiError ?? "You've hit your session limit · resets 7:20pm (Europe/Berlin)",
    account: live?.account ?? ended?.account ?? 'jane.roe@example.com',
  }
}

/** The thresholds the agent-bridge hook gets for a session, as the service counts them, with nothing pinned. */
export function fakeCheckpoint(view: SessionView): SessionCheckpoint {
  const threshold = sessionThreshold({ pinned: null, spent: spentOf(view.tokens), window: view.contextWindow, shares: DEFAULT_SHARES, agent: view.agent, compactAt: null })
  return { project: 'example', task: view.task, handoffs: 0, ...threshold, context: view.contextTokens, note: '.temp/handoff.md' }
}
