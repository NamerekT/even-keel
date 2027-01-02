import { GLOBAL_ACCOUNT, type AccountEntry } from '../../../src/account/model.js'
import type { ChatCard, ChatChoice, ChatMachine, ChatMachines, ChatPage } from '../../../src/chats/model.js'
import { fail } from '../../../src/notice/notice.js'
import type { Mail, SessionMail } from '../../../src/sessions/mail.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { chatSwitches } from '../pages/chatPackages.js'
import { BUSY_MS, busyEvent } from './fakeBusyChats.js'
import { FAKE_PERMISSION } from './fakeChat.js'
import { session } from './fakeSessions.js'
import { FakeTurns, TURN_MS } from './fakeTurn.js'

/** How long a fake chat works on a message before it answers. */
const ANSWER_MS = 3_000

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

/** The folder of `agent` the fake state has, else `fallback`: the account pill names a real entry. */
function accountOf(state: EvenKeelState, agent: string, fallback: string): string {
  return state.account.accounts.find((entry) => entry.agent === agent)?.key ?? fallback
}

/** The machines a project's chat may run on (BTN-1614), turned off ones too, the own machine first; none — the own one alone. */
function poolOf(state: EvenKeelState, project: string): string[] {
  const own = state.ownMachine ?? 'pc'
  const pool = (state.projectMachines ?? state.pools)?.[project] ?? []
  return [own, ...pool.filter((id) => id !== own)]
}

/**
 * A machine with a long token waiting beside its `~/.claude` (`?machines=spare`): both folders as its panel has them,
 * in place of the hub's account of their e-mail. `marked: false` — a build that marks none spare (BTN-2696).
 */
function spareAccounts(state: EvenKeelState, machine: string, far: AccountEntry[], marked: boolean): AccountEntry[] | undefined {
  const told = state.machineSignIns?.find((each) => each.machine === machine)?.accounts
  if (told?.some((folder) => folder.spare) !== true) return undefined
  const email = told[0]!.email
  const held = state.account.accounts.find((entry) => entry.status?.email === email) ?? state.account.accounts[0]!
  const folders = told.map((folder): AccountEntry => ({
    ...held,
    key: folder.key,
    name: null,
    global: folder.key === GLOBAL_ACCOUNT,
    projects: folder.key === GLOBAL_ACCOUNT ? held.projects : [],
    ...(marked && folder.spare && { spare: true }),
  }))
  return [...folders, ...far.filter((entry) => entry.status?.email !== email)]
}

/**
 * `chats/machines` of the fake: the own machine, the first one elsewhere with all but the first of the own accounts,
 * as its mirror would have them — without the hub's names, which the window puts back by e-mail (BTN-1670), and with
 * a folder signed out there, which it leaves out — the second one off the link, and any further one as the first.
 */
function machinesOf(state: EvenKeelState, project: string, marked: boolean): ChatMachines {
  const ids = poolOf(state, project)
  const far = state.account.accounts.slice(1).map((entry) => ({ ...entry, name: null }))
  const out = state.account.accounts[0] === undefined ? [] : [{ ...state.account.accounts[0], key: 'signed-out', name: null, needsLogin: true, limits: null }]
  const machines: ChatMachine[] = ids.map((id, index) => ({
    id,
    name: state.machineNames?.[id] ?? id,
    own: index === 0,
    block: index === 2 ? 'offline' : null,
    accounts: index === 1 || index > 2 ? { ...state.account, accounts: [...(spareAccounts(state, id, far, marked) ?? far), ...out] } : null,
  }))
  return { machines, picked: ids[0] ?? null }
}

function card(state: EvenKeelState, project: string, patch: Partial<ChatCard> & Pick<ChatCard, 'id'>): ChatCard {
  return {
    project,
    machine: state.ownMachine ?? 'pc',
    title: null,
    agent: 'claude',
    account: accountOf(state, 'claude', 'global'),
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    state: 'answered',
    context: { tokens: 24_000, window: 200_000 },
    last: null,
    lastAt: ago(5),
    unread: false,
    sessionId: null,
    archivedAt: null,
    successor: null,
    previous: null,
    ...patch,
    raisedAt: patch.raisedAt ?? patch.lastAt ?? ago(5),
  }
}

/**
 * The waiting chat's id in the service's shape (`chat-<12 hex>`, `isChatName`), one per project, so the link of its
 * question's notification opens it: `/p/<project>#<id>` (BTN-2056).
 */
export function waitingChatId(project: string): string {
  return fakeChatId(project, 1)
}

/** The first of the archived chats' numbers, and of the chats made while the page runs. */
const ARCHIVED = 0x100
const NEW = 0x1000

/**
 * A fake chat's id in the service's shape, so `/p/<project>#<id>` opens it as it opens a real one (BTN-2071): the
 * project's hash, then the chat's number.
 */
export function fakeChatId(project: string, number: number): string {
  let hash = 0x811c9dc5
  for (const char of project) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0
  return `chat-${hash.toString(16).padStart(8, '0')}${number.toString(16).padStart(4, '0')}`
}

function active(state: EvenKeelState, project: string): ChatCard[] {
  const work = state.account.accounts.find((entry) => entry.agent === 'claude' && !entry.global)?.key ?? accountOf(state, 'claude', 'global')
  return [
    card(state, project, {
      id: waitingChatId(project),
      title: 'Why does the release script skip the changelog',
      account: work,
      state: 'waiting',
      context: { tokens: 24_000, window: 200_000 },
      last: { from: 'ask', text: 'Should the changelog step run before the version bump, or stay after it as the release notes expect?', at: ago(2) },
      lastAt: ago(2),
      sessionId: `${project}-chat-session-1`,
    }),
    card(state, project, {
      id: fakeChatId(project, 2),
      // On the first machine elsewhere of a pool with several, so the card shows its machine.
      ...(poolOf(state, project)[1] === undefined ? {} : { machine: poolOf(state, project)[1] }),
      title: 'Plan the cache warm-up for long tasks',
      model: 'claude-opus-5-5',
      effort: 'high',
      state: 'answered',
      context: { tokens: 412_000, window: 1_000_000 },
      last: {
        from: 'agent',
        text: 'Three options fit the budget: a ping before the window runs out, a shorter prompt for the resume, or a fork that only reads. The first one is the cheapest and needs no change of the chain; the other two touch the session and need an entry in the exceptions list.',
        at: ago(9),
      },
      lastAt: ago(9),
      unread: true,
      sessionId: `${project}-chat-session-2`,
      // It goes on from the first archived chat, whose successor it is (BTN-1232).
      previous: fakeChatId(project, ARCHIVED + 1),
    }),
    card(state, project, {
      id: fakeChatId(project, 3),
      title: 'Read the flaky e2e logs of the Windows runner',
      state: 'working',
      context: { tokens: 61_000, window: 200_000 },
      last: { from: 'user', text: 'Look at the last three runs of the chain e2e and tell me which step times out.', at: ago(1) },
      lastAt: ago(1),
      sessionId: `${project}-chat-session-3`,
      // The one continuation of the second archived chat, with a title long enough to be cut on its button (BTN-2071).
      previous: fakeChatId(project, ARCHIVED + 2),
    }),
    card(state, project, {
      id: fakeChatId(project, 4),
      title: 'Sketch the export format',
      agent: 'codex',
      account: accountOf(state, 'codex', 'codex'),
      model: 'gpt-6.1-sol',
      effort: 'medium',
      state: 'cold',
      context: { tokens: 88_000, window: 400_000 },
      last: { from: 'agent', text: 'A JSON file per task with its comments inline is the simplest to import back.', at: ago(140) },
      lastAt: ago(140),
      sessionId: `${project}-chat-session-4`,
      // A second continuation of the first archived chat, a fork of it (BTN-2072): its archive row counts both.
      previous: fakeChatId(project, ARCHIVED + 1),
    }),
  ]
}

const ARCHIVED_TITLES = [
  'Rename the settings keys',
  'Check the badge colours',
  'Why the backup ran twice',
  'Draft the release notes',
  'Count the open questions',
  'Trace the slow page load',
  'Split the long settings file',
  'Review the tracker adapter',
  'Explain the limits poll',
  'Find the dead CSS rules',
]

function archived(state: EvenKeelState, project: string, successor: string): ChatCard[] {
  return Array.from({ length: 25 }, (_, index) =>
    card(state, project, {
      id: fakeChatId(project, ARCHIVED + index + 1),
      title: `${ARCHIVED_TITLES[index % ARCHIVED_TITLES.length]}${index < ARCHIVED_TITLES.length ? '' : ` (${Math.floor(index / ARCHIVED_TITLES.length) + 1})`}`,
      state: 'archived',
      context: null,
      last: { from: index % 3 === 0 ? 'user' : 'agent', text: index % 3 === 0 ? 'Thanks, that is enough for now.' : 'Done: the change is in the branch and the tests pass.', at: ago(60 * 24 * (index + 1)) },
      lastAt: ago(60 * 24 * (index + 1)),
      archivedAt: ago(60 * 24 * (index + 1) - 30),
      sessionId: `${project}-archived-session-${index + 1}`,
      // The first one went on in a new session (BTN-1232 writes the link; the fake shows how it looks).
      successor: index === 0 ? successor : null,
    }),
  )
}

/** `?chats=long`'s first chat: OpenCode on a free OpenRouter model whose catalogue name is long (BTN-1348). */
function longModelChat(state: EvenKeelState, project: string): ChatCard {
  return card(state, project, {
    id: fakeChatId(project, 0x200),
    title: 'Compare the long model names',
    agent: 'opencode',
    account: accountOf(state, 'opencode', 'opencode'),
    model: 'openrouter/nvidia/llama-3.1-nemotron-ultra-253b-v1:free',
    modelTitle: 'NVIDIA: Llama 3.1 Nemotron Ultra 253B v1 (free)',
    effort: 'high',
    context: { tokens: 96_000, window: 131_072 },
    last: { from: 'agent', text: 'The footer cuts the name and keeps the free badge.', at: ago(3) },
    lastAt: ago(3),
    sessionId: `${project}-chat-session-long`,
  })
}

/** `?chats=tools`: OpenCode, whose change of packages rereads the chat, a browser of its own on (BTN-2320). */
function toolsChat(state: EvenKeelState, project: string): ChatCard {
  return card(state, project, {
    id: fakeChatId(project, 0x204),
    title: 'Pick the tools for the export',
    agent: 'opencode',
    account: accountOf(state, 'opencode', 'opencode'),
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'medium',
    context: { tokens: 80_000, window: 131_072 },
    last: { from: 'agent', text: 'The export reads the tasks and writes one file.', at: ago(1) },
    lastAt: ago(1),
    sessionId: `${project}-chat-session-tools`,
    packages: { 'browser@example': true },
  })
}

/** One time a load: a returned letter dated anew on each read of the mailbox goes back into the field again. */
const LOADED = Date.now()
const posted = (minutes: number) => new Date(LOADED - minutes * 60_000).toISOString()

/**
 * A letter of a fake chat's mailbox: the working chat's is waiting with a picture (BTN-1431), the cold Codex one's came
 * back (BTN-1346).
 */
function fakeMail(card: ChatCard): Mail[] {
  const letter = { id: 0, task: card.id, sessionId: card.sessionId ?? '', files: [], event: null, reason: null, settledAt: null }
  if (card.id === fakeChatId(card.project, 3)) {
    const files = ['C:\\repos\\example-project\\.temp\\inbox\\paste-20261121-160801.png']
    return [{ ...letter, id: 1, text: 'Only the runs on the Windows runner, please.', files, postedAt: posted(0.5), fate: 'waiting' }]
  }
  if (card.id === fakeChatId(card.project, 4))
    return [{ ...letter, id: 2, text: 'Add the attachments to the format too.', postedAt: posted(142), fate: 'returned', reason: 'gone', settledAt: posted(141) }]
  return []
}

/** A renewed chat's own packages, as the server keeps them: the window's, `{}` for none, else the old chat's (BTN-2051). */
function ownPackagesAfter(body: Record<string, unknown>, old: ChatCard): Pick<ChatCard, 'packages'> {
  const sent = typeof body.packages === 'object' && body.packages !== null ? (body.packages as Record<string, boolean>) : old.packages
  return sent !== undefined && Object.keys(sent).length > 0 ? { packages: sent } : {}
}

/**
 * The project chats of `dev:fake` (BTN-1231): `?chats=none` — none, `?chats=many` — a dozen active ones, `?chats=long`
 * an OpenCode one with a long model name first, `?chats=packages` a last choice and the first chat with packages of their own, `?chats=tools` an OpenCode one
 * whose session works with packages of its own (with `?packages=chat`), `?chats=empty`
 * an untitled chat with no session too, `?chats=cutOff` the Codex one's turn broken off by a restart, `?chats=live` — a message runs a whole turn (`fakeTurn.ts`), `?chats=busy` — two sessions
 * work, end their turns and are written to by themselves (`fakeBusyChats.ts`); by default four active (waiting, answered unread, working, cold on
 * Codex) and 25 archived; `?chats=away` with `?chain=pins` — the last choice's machine is off the link, `?chats=launchFails` — "New session with this message"
 * archives the chat and its new session does not start (BTN-2830). Kept per page load, so a new chat, a message and a read stay until a reload.
 * `changed` — a chat's session changed by itself, not on a query or a command of the page.
 */
export function fakeChats(mode: string | null, changed: () => void = () => {}) {
  const turns = mode === 'live' ? new FakeTurns() : null
  const lists = new Map<string, { active: ChatCard[]; archived: ChatCard[]; choice: ChatChoice | null }>()
  let made = 0
  /** What the `tools` chat's session works with: the servers on as the page loaded, until its next message. */
  let started: string[] | null = null

  const listOf = (state: EvenKeelState, project: string) => {
    let list = lists.get(project)
    if (list === undefined) {
      const cards = mode === 'none' ? [] : mode === 'long' ? [longModelChat(state, project), ...active(state, project)] : mode === 'tools' ? [toolsChat(state, project), ...active(state, project)] : active(state, project)
      // `?chats=empty`: an untitled chat with no session yet, its menu offers Delete (BTN-1775).
      if (mode === 'empty') cards.unshift(card(state, project, { id: fakeChatId(project, 0x201), title: null, state: 'new', context: null, last: null, sessionId: null, lastAt: ago(2) }))
      // `?chats=columns`: the cards' shared columns (BTN-2069) — a cold chat on a long machine and account names, its own
      // message last, and an untitled one with no messages.
      if (mode === 'columns') {
        cards.push(
          card(state, project, {
            id: fakeChatId(project, 0x202),
            machine: 'example-build-server-in-the-basement',
            title: 'Measure the build cache on the long-named machine',
            account: 'john.doe.with.a.long.account.name@example.com',
            model: 'claude-opus-5-5',
            effort: 'max',
            state: 'cold',
            context: { tokens: 151_000, window: 200_000 },
            last: { from: 'user', text: 'Run the build twice and compare how much of the cache the second run reuses on that machine.', at: ago(300) },
            lastAt: ago(300),
            sessionId: `${project}-columns-session`,
          }),
          card(state, project, { id: fakeChatId(project, 0x203), title: null, state: 'cold', context: null, last: null, lastAt: ago(800), sessionId: `${project}-columns-quiet` }),
        )
      }
      // `?chats=cutOff`: a restart broke the Codex chat's turn off, its message unanswered (EKR-192).
      if (mode === 'cutOff') {
        const at = cards.findIndex((each) => each.agent === 'codex')
        if (at >= 0) cards[at] = { ...cards[at]!, state: 'waiting', cutOff: true, last: { from: 'user', text: 'Run the export on the sample project and show me the file.', at: ago(3) }, lastAt: ago(3) }
      }
      // `?chats=packages`: the first chat has packages of its own too, which "Continue in new session" offers (BTN-2051).
      if (mode === 'packages' && cards[0] !== undefined) cards[0] = { ...cards[0], packages: { 'github@even-keel': true, forgejo: false } }
      const busy = mode === 'busy' ? { first: fakeChatId(project, 3), second: fakeChatId(project, 2), cold: fakeChatId(project, 4) } : null
      if (busy !== null) {
        const at = cards.findIndex((each) => each.id === busy.second)
        cards[at] = { ...cards[at]!, state: 'working', unread: false }
        let step = 0
        setInterval(() => {
          const { id, patch } = busyEvent(step++, busy, new Date().toISOString())
          replace(id, patch)
          changed()
        }, BUSY_MS)
      }
      const extra =
        mode === 'many' || busy !== null
          ? Array.from({ length: busy === null ? 8 : 4 }, (_, index) =>
              card(state, project, { id: fakeChatId(project, 0x300 + index + 1), title: `Side question ${index + 1}`, last: { from: 'agent', text: 'Answered.', at: ago(30 + index * 20) }, lastAt: ago(30 + index * 20) }),
            )
          : []
      list = {
        active: [...cards, ...extra],
        archived: mode === 'none' ? [] : archived(state, project, cards[1]?.id ?? ''),
        choice:
          mode === 'none'
            ? null
            : {
                account: accountOf(state, 'claude', 'global'),
                model: 'claude-sonnet-5-5',
                effort: 'medium',
                // The "More" window with the chat's own values, one of a package out of the catalog (BTN-1696).
                ...(mode === 'packages' && { packages: { 'github@even-keel': true, forgejo: false, 'old-review@example': true } }),
                // The last chat went to the first machine elsewhere of a pool with several: the window offers it (BTN-1710);
                // `?chats=away` — to the second, off the link, which stays picked (BTN-2424).
                ...(poolOf(state, project)[1] !== undefined && { machine: poolOf(state, project)[mode === 'away' ? 2 : 1] }),
              },
      }
      lists.set(project, list)
    }
    return list
  }

  /** A renamed chat's title before its first rename. */
  const automatic = new Map<string, string | null>()

  const find = (id: string) => {
    for (const list of lists.values()) {
      const found = list.active.find((each) => each.id === id)
      if (found !== undefined) return { list, found }
    }
    return undefined
  }
  const findArchived = (id: string) => {
    for (const list of lists.values()) {
      const found = list.archived.find((each) => each.id === id)
      if (found !== undefined) return { list, found }
    }
    return undefined
  }
  /** The archive row's newest continuation and their number, as the server reads them by `previous` (BTN-2072). */
  const continuedOf = (list: { active: ChatCard[]; archived: ChatCard[] }, id: string): ChatCard['continued'] => {
    const next = [...list.active, ...list.archived].filter((each) => each.previous === id).sort((a, b) => a.lastAt.localeCompare(b.lastAt))
    const last = next.at(-1)
    return last === undefined ? undefined : { id: last.id, title: last.title, count: next.length }
  }

  const replace = (id: string, patch: Partial<ChatCard>): ChatCard | undefined => {
    const hit = find(id)
    if (hit === undefined) return undefined
    const next = { ...hit.found, ...patch }
    hit.list.active = hit.list.active.map((each) => (each.id === id ? next : each))
    return next
  }

  const sorted = (cards: ChatCard[]) =>
    [...cards].sort((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting') || b.raisedAt.localeCompare(a.raisedAt))

  return {
    /** The turns of `?chats=live`; `null` in every other mode. */
    turns,
    /**
     * The page's mailbox rows of the chats' sessions: a Claude one's inbox is known (BTN-1345), the others ask for mail from
     * their hooks (BTN-1346). The working chat holds a waiting letter, the cold Codex one a returned letter.
     */
    mailbox(): Record<string, SessionMail> {
      const cards = [...lists.values()].flatMap((list) => list.active)
      return Object.fromEntries(
        cards.flatMap((card) => (card.sessionId === null ? [] : [[card.sessionId, { listens: true, steers: false, mail: fakeMail(card) }]])),
      )
    },
    /**
     * The views of the active chats' sessions, as the server's monitor finds a chat's session by its name: a working chat's
     * session works, so its window shows the turn line (BTN-1427). The others have none, as a session gone quiet; `ids`
     * names every chat session whose view the state drops first.
     */
    sessions(state: EvenKeelState): { ids: Set<string>; views: SessionView[] } {
      const cards = [...lists.values()].flatMap((list) => list.active)
      const ids = new Set(cards.flatMap((card) => (card.sessionId === null ? [] : [card.sessionId])))
      const views = cards.flatMap((card): SessionView[] => {
        if (card.sessionId === null) return []
        const own = { sessionId: card.sessionId, agent: card.agent, account: card.account, model: card.model, effort: card.effort, branch: null }
        if (mode === 'tools' && card.id === fakeChatId(card.project, 0x204)) {
          const on = chatSwitches(state.packages, card.project, card.packages ?? {}).filter((row) => row.enabled && !row.builtIn).map((row) => row.name)
          started ??= on
          const changed = on.length !== started.length || on.some((name) => !started!.includes(name))
          const packages = { active: started, failed: ['browser@example'], ...(changed && { wanted: on }) }
          return [{ ...session(card.id, card.context?.tokens ?? 0, card.state === 'working' ? 'working' : 'waiting'), ...own, waitingFor: null, cache: null, toolsBreakCache: true, packages }]
        }
        if (card.state === 'working') return [{ ...session(card.id, card.context?.tokens ?? 0, 'working'), ...own }]
        if (card.cutOff === true) return [{ ...session(card.id, card.context?.tokens ?? 0, 'waiting'), ...own, cutOff: true }]
        // `?chats=permission`: the first chat's session waits on a tool call to approve (BTN-1769).
        if (mode === 'permission' && card.state === 'waiting' && card.id === waitingChatId(card.project)) {
          return [{ ...session(card.id, card.context?.tokens ?? 0, 'waiting'), ...own, waitingFor: 'permission prompt', asking: true, ask: FAKE_PERMISSION }]
        }
        return []
      })
      return { ids, views }
    },
    /** The answer to a chats query; `undefined` — not one of them. */
    query(state: EvenKeelState, name: string, body: Record<string, unknown>): unknown {
      if (!name.startsWith('chats/')) return undefined
      const project = String(body.project ?? '')
      if (name === 'chats/list') {
        const list = listOf(state, project)
        return { chats: sorted(list.active), choice: list.choice }
      }
      if (name === 'chats/archive') {
        const words = String(body.words ?? '').trim().toLowerCase()
        const size = Number(body.size)
        const list = listOf(state, project)
        const matching = list.archived.filter((each) => words === '' || `${each.title ?? ''} ${each.last?.text ?? ''}`.toLowerCase().includes(words))
        const page = Math.min(Number(body.page ?? 0), Math.max(0, Math.ceil(matching.length / size) - 1))
        const shown = matching.slice(page * size, (page + 1) * size).map((each) => {
          const continued = continuedOf(list, each.id)
          return continued === undefined ? each : { ...each, continued }
        })
        return { chats: shown, total: matching.length, page } satisfies ChatPage
      }
      if (name === 'chats/machines') return machinesOf(state, project, mode !== 'unmarked')
      if (name === 'chats/remember') {
        // The window keeps its pick at once, no chat made (BTN-2045).
        const machine = typeof body.machine === 'string' ? body.machine : (state.ownMachine ?? 'pc')
        const packages = typeof body.packages === 'object' && body.packages !== null ? { packages: body.packages as Record<string, boolean> } : {}
        listOf(state, project).choice = { account: String(body.account), model: (body.model as string | null) ?? null, effort: (body.effort as string | null) ?? null, machine, ...packages }
        return {}
      }
      if (name === 'chats/create') {
        const list = listOf(state, project)
        const choice: ChatChoice = { account: String(body.account), model: (body.model as string | null) ?? null, effort: (body.effort as string | null) ?? null }
        const agent = state.account.accounts.find((entry) => entry.key === choice.account)?.agent ?? 'claude'
        const machine = typeof body.machine === 'string' ? body.machine : (state.ownMachine ?? 'pc')
        made += 1
        const created = card(state, project, { id: fakeChatId(project, NEW + made), agent, ...choice, machine, state: 'new', context: null, lastAt: new Date().toISOString() })
        list.active = [created, ...list.active]
        // The window opens with the last choice of packages (BTN-1696) and its machine (BTN-1710) again.
        list.choice = { ...choice, machine, ...(typeof body.packages === 'object' && body.packages !== null && { packages: body.packages as Record<string, boolean> }) }
        return created
      }
      if (name === 'chats/chat') {
        const id = String(body.id)
        return find(id)?.found ?? [...lists.values()].flatMap((list) => list.archived).find((each) => each.id === id) ?? null
      }
      if (name === 'chats/continuations') {
        const id = String(body.id)
        return [...lists.values()].flatMap((list) => [...list.active, ...list.archived]).filter((each) => each.previous === id).sort((a, b) => a.lastAt.localeCompare(b.lastAt))
      }
      if (name === 'chats/renew') {
        // The old chat goes to the archive with a link to the new one, which starts with the message (BTN-1232).
        const hit = find(String(body.id))
        if (hit === undefined) return null
        const choice: ChatChoice = { account: String(body.account), model: (body.model as string | null) ?? null, effort: (body.effort as string | null) ?? null }
        const agent = state.account.accounts.find((entry) => entry.key === choice.account)?.agent ?? 'claude'
        const text = String(body.text ?? '')
        const at = new Date().toISOString()
        // The new session may go to another machine (BTN-1711).
        const machine = typeof body.machine === 'string' ? body.machine : hit.found.machine
        made += 1
        const failed = mode === 'launchFails'
        const next = card(state, hit.found.project, {
          id: fakeChatId(hit.found.project, NEW + made),
          agent,
          ...choice,
          ...(machine !== undefined && { machine }),
          title: hit.found.title,
          state: failed ? 'new' : 'starting',
          sessionId: null,
          context: null,
          last: { from: 'user', text, at },
          lastAt: at,
          previous: hit.found.id,
          ...ownPackagesAfter(body, hit.found),
        })
        hit.list.active = [next, ...hit.list.active.filter((each) => each.id !== hit.found.id)]
        hit.list.archived = [{ ...hit.found, state: 'archived', archivedAt: at, successor: next.id, unread: false }, ...hit.list.archived]
        if (automatic.has(hit.found.id)) automatic.set(next.id, automatic.get(hit.found.id)!)
        if (failed) throw fail('chats.noMachine', {})
        setTimeout(() => replace(next.id, { state: 'working', sessionId: `${next.id}-session` }), ANSWER_MS / 2)
        setTimeout(() => replace(next.id, { state: 'answered', unread: true, last: { from: 'agent', text: 'Picked up where the last chat stopped: the step waits on a port another run holds.', at: new Date().toISOString() } }), ANSWER_MS * 2)
        return next
      }
      if (name === 'chats/continue') {
        // An early continue (BTN-1776): the old chat goes to the archive at once, the new one waits for its first message.
        // An archived chat is forked (BTN-2072): it stays as it is, the new one names it as `previous`.
        const fork = find(String(body.id)) === undefined ? findArchived(String(body.id)) : undefined
        const hit = find(String(body.id)) ?? fork
        if (hit === undefined) return null
        const choice: ChatChoice = { account: String(body.account), model: (body.model as string | null) ?? null, effort: (body.effort as string | null) ?? null }
        const agent = state.account.accounts.find((entry) => entry.key === choice.account)?.agent ?? 'claude'
        const at = new Date().toISOString()
        const machine = typeof body.machine === 'string' ? body.machine : hit.found.machine
        made += 1
        const next = card(state, hit.found.project, {
          id: fakeChatId(hit.found.project, NEW + made),
          agent,
          ...choice,
          ...(machine !== undefined && { machine }),
          title: hit.found.title,
          state: 'new',
          sessionId: null,
          context: null,
          last: null,
          lastAt: at,
          previous: hit.found.id,
          ...ownPackagesAfter(body, hit.found),
        })
        if (fork !== undefined) {
          hit.list.active = [next, ...hit.list.active]
          return next
        }
        hit.list.active = [next, ...hit.list.active.filter((each) => each.id !== hit.found.id)]
        hit.list.archived = [{ ...hit.found, state: 'archived', archivedAt: at, successor: next.id, unread: false }, ...hit.list.archived]
        return next
      }
      if (name === 'chats/rename') {
        // The user's name of the chat (BTN-1774); an empty one brings back the title it had before.
        const id = String(body.id)
        const hit = find(id)
        if (hit === undefined) return null
        if (!automatic.has(id)) automatic.set(id, hit.found.title)
        const named = String(body.name ?? '').trim()
        return replace(id, { title: named === '' ? automatic.get(id)! : named })
      }
      return undefined
    },

    /** Runs a chats command; `false` — not one of them. */
    command(name: string, body: Record<string, unknown>): boolean {
      const id = String(body.id ?? '')
      if (name === 'chats/read') {
        replace(id, { unread: false })
        return true
      }
      if (name === 'chats/packages') {
        const own = body.packages as Record<string, boolean>
        replace(id, { packages: Object.keys(own).length > 0 ? own : undefined })
        changed()
        return true
      }
      if (name === 'chats/send') {
        const text = String(body.text ?? '')
        const at = new Date().toISOString()
        const hit = find(id)
        if (hit === undefined) return true
        replace(id, {
          title: hit.found.title ?? text.slice(0, 60),
          state: 'working',
          last: { from: 'user', text, at },
          lastAt: at,
          raisedAt: at,
          sessionId: hit.found.sessionId ?? `${id}-session`,
          context: hit.found.context ?? { tokens: 18_000, window: 200_000 },
        })
        const names = (Array.isArray(body.files) ? body.files : []).map((file: { name?: unknown }) => String(file.name))
        turns?.send(hit.found.sessionId ?? `${id}-session`, text, names)
        setTimeout(() => {
          // A message sent during the turn starts it again: only the last one's end answers.
          if (turns !== null && find(id)?.found.lastAt !== at) return
          const now = new Date().toISOString()
          replace(id, { state: 'answered', unread: true, last: { from: 'agent', text: 'Here is what I found: the step waits on a port another run holds.', at: now }, lastAt: now, raisedAt: now })
          changed()
        }, turns === null ? ANSWER_MS : TURN_MS)
        // The send went through, but its answer was lost on the way back, as on a service restart (BTN-1847).
        if (mode === 'noAnswer') throw fail('request.noAnswer', {})
        return true
      }
      // The ⋯ menu (BTN-1775): a chat with a session goes to the archive, an empty one is gone for good.
      if (name === 'chats/hide' || name === 'chats/delete') {
        const hit = find(id)
        if (hit === undefined) return true
        hit.list.active = hit.list.active.filter((each) => each.id !== id)
        if (name === 'chats/hide') hit.list.archived = [{ ...hit.found, state: 'archived', archivedAt: new Date().toISOString(), unread: false }, ...hit.list.archived]
        return true
      }
      return name.startsWith('chats/')
    },
  }
}
