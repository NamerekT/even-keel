import { vi } from 'vitest'
import type { AccountView } from '../account/model.js'
import type { ConsentCard } from '../browser/consents.js'
import type { LaunchEntry } from '../chain/model.js'
import type { HandoffSnapshot } from '../chain/snapshots.js'
import type { AccountTie, LimitsPlan } from '../limits/polls.js'
import type { UsageHealth } from '../limits/usage.js'
import { HubEnd } from '../link/hub.js'
import { FINGERPRINT, HUB_ADDRESS, MemoryHubStore, MemoryMachineStore, Wire } from '../link/link.fixture.js'
import { MachineEnd } from '../link/machine.js'
import { bearerOf, parseToken, type NumberedCommand } from '../link/protocol.js'
import { fail } from '../notice/notice.js'
import type { FoundRepository, PackagesHeld, SessionView, TaskWork } from '../state.js'
import { runsStamp, type HubBrief } from './brief.js'
import type { SessionMail } from '../sessions/mail.js'
import { Writes, type Db } from '../storage/database.js'
import { Assignments } from './assignments.js'
import { MachineMoves, type HeldMove, type MovesAlone } from './moves.js'
import type { MachinePort } from './port.js'
import { MachineRecords } from './records.js'
import { RemoteMachine, type RemoteDeps } from './remote.js'
import { MachineRunner } from './runner.js'
import type { MachineServices } from './services.js'

export const PROJECT = '11111111-1111-4111-8111-111111111111'
export const REPO = 'C:/repos/example'
export const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

/** A machine whose sessions are a map: a launch waits at `gate`, then the task has a live session. */
export function machineOf() {
  const state = {
    live: {} as Record<string, string>,
    /** Tasks whose session stopped: the machine still knows them, by session id. */
    stopped: {} as Record<string, string>,
    /** By task, the stopped session's checkpoint and message note (BTN-2124). */
    marks: {} as Record<string, { checkpoint: string | null; note: string | null }>,
    launches: [] as string[],
    gate: Promise.resolve() as Promise<void>,
    read: true,
    refuseFinish: false,
    views: [] as SessionView[],
    mail: {} as Record<string, SessionMail>,
    panel: { active: 'main', accounts: [], login: null, loginBlock: null, apps: [], pool: [], missing: [] } as AccountView,
    usage: {} as Record<string, UsageHealth>,
    owners: {} as Record<string, string>,
    compactions: {} as Record<string, number>,
    identities: {} as Record<string, AccountTie>,
    plans: [] as LimitsPlan[],
    briefs: [] as HubBrief[],
    works: {} as Record<string, Record<string, TaskWork>>,
    gitFound: {} as Record<string, FoundRepository>,
    consents: [] as ConsentCard[],
    /** What holds the project's packages; absent — they are ready. */
    held: undefined as PackagesHeld | undefined,
  }
  const local = {
    launch: async (_project: string, task: string) => {
      state.launches.push(task)
      await state.gate
      state.live[task] = `session-${state.launches.length}`
      return { sessionId: state.live[task] }
    },
    finish: async (_project: string, task: string) => {
      if (state.refuseFinish) throw fail('slot.busyStart', { slot: `${REPO}/.claude/worktrees/example`, sessions: ['ABC-2 (session-9)'], task })
      delete state.live[task]
      return { warnings: [], syncError: null }
    },
    head: async () => null,
    changes: async () => ({ ahead: 0, files: [] }),
    liveSession: (task: string) => state.live[task],
    busy: (task: string) => task in state.live,
    midTurn: () => false,
    shell: () => false,
    asked: () => null,
    unaskedDialog: () => false,
    limited: () => undefined,
    handoff: (task: string) => (task in state.stopped ? { sessionId: state.stopped[task], ...state.marks[task] } : undefined),
    sessionsRead: () => state.read,
    accountsRead: () => true,
    reportedTree: () => null,
    account: () => ({ id: 'main/john@example.com', ready: true }),
    launchBlock: () => undefined,
    sessionBlock: () => undefined,
    limitReset: () => null,
    limitResetAfter: () => null,
    limitsUnread: () => undefined,
    packagesBlocked: () => state.held !== undefined,
    packagesHeld: () => state.held,
    packagesPause: () => undefined,
    trackerMissing: () => undefined,
  } as unknown as MachinePort
  return { state, local }
}

/** The hub and one machine over the link; the machine makes the moves of a task's session (`MachineMoves`). */
export async function bench(brief?: RemoteDeps['brief'], note?: RemoteDeps['note'], services?: MachineServices, runsOf?: RemoteDeps['runsOf']) {
  const hubStore = new MemoryHubStore()
  const machineStore = new MemoryMachineStore()
  await machineStore.agree(PROJECT, REPO)
  const log: string[] = []
  const snapshots: HandoffSnapshot[] = []
  /** The message notes the hub kept: the task, the session and the note (BTN-2124). */
  const notes: Array<[string, string, string | null | undefined]> = []
  /** What the hub's mailbox took from the machine: the task, the session, the text and the files. */
  const hubMail: Array<[string, string, string, string[]]> = []
  const journal: LaunchEntry[] = []
  const { state, local } = machineOf()
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const db = { query: async (sql: string, params: unknown[] = []) => (queries.push({ sql, params }), { rows: [] }) } as unknown as Db
  /** By task, the machine it was moved off by hand (BTN-1270). */
  const moved = new Map<string, string>()
  /** By task, another machine of the hub with a live session of it (BTN-1625). */
  const liveElsewhere = new Map<string, string>()
  const assignments = await Assignments.open({
    db,
    writes: new Writes((line) => log.push(line)),
    order: () => [],
    movedFrom: (_project, task) => moved.get(task),
    liveElsewhere: (_project, task, machine) => (liveElsewhere.get(task) === machine ? undefined : liveElsewhere.get(task)),
  })
  queries.length = 0
  let id = ''
  const remote: RemoteMachine = new RemoteMachine({
    send: (machine, command) => hub.send(machine, command),
    machine: () => id,
    projectOf: () => PROJECT,
    projectOfSession: () => PROJECT,
    lastSession: () => undefined,
    ...(brief === undefined ? {} : { brief }),
    ...(note === undefined ? {} : { note }),
    ...(runsOf === undefined ? {} : { runsOf }),
    saveSnapshot: (snapshot) => void snapshots.push(snapshot),
    keepNote: async (task, session) => void notes.push([task, session.sessionId, session.note]),
    mail: (task, sessionId, text, files) => void hubMail.push([task, sessionId, text, files]),
    assigned: (project, task) => assignments.assign(project, task, id),
    released: (project, task) => assignments.release(project, task),
    held: (named, live) => assignments.reconcile(id, named, live),
    log: (line) => log.push(line),
  })
  const hub: HubEnd = new HubEnd({ store: hubStore, handlers: remote.handlers(), log: (line) => log.push(line) })
  const token = parseToken(await hub.issue('Example server', HUB_ADDRESS, FINGERPRINT))!
  id = token.machine
  const wire = new Wire(hub, bearerOf(token))
  const ran: NumberedCommand[] = []
  /** The held moves of a machine that moves without its hub, as its database keeps them across restarts. */
  let kept: HeldMove[] = []
  /**
   * The machine's process: a new one on the same store is the machine after a restart. `alone` — it moves the tasks the
   * hub gave it while the link is down (BTN-1226).
   */
  // The journal as the machine's service keeps it; what its outbox sends is not this bench's.
  const records = new MachineRecords(async () => undefined, journal)
  const boot = (name: string, alone?: { permits?: MovesAlone['permits'] }) => {
    const moves: MachineMoves = new MachineMoves({
      local,
      emit: (type, payload) => end.emit(type, payload),
      journal: (entry) => void records.launch(entry),
      now: () => new Date(),
      log: (line) => log.push(line),
      ...(alone === undefined ? {} : {
        alone: {
          online: () => end.status().state === 'online',
          permits: alone.permits ?? (() => true),
          keep: { load: async () => structuredClone(kept), save: (held) => void (kept = structuredClone(held)) },
        },
      }),
    })
    const runner: MachineRunner = new MachineRunner({
      local,
      emit: (type, payload) => end.emit(type, payload),
      boot: name,
      projects: () => [PROJECT],
      tasks: () => Object.entries({ ...state.stopped, ...state.live }).map(([task, session]) => ({ task, sessions: [session] })),
      runs: () => [],
      runsStamp: (project) => runsStamp(state.briefs.at(-1)?.runs[project]),
      reported: () => [],
      model: () => null,
      accounts: () => ['main'],
      limitsOf: () => null,
      ledger: () => ({}),
      sessions: () => state.views,
      mailbox: () => state.mail,
      panel: () => state.panel,
      usageOf: (account) => state.usage[account] ?? { state: 'waiting', reason: null, since: null },
      owners: () => state.owners,
      compactions: () => state.compactions,
      identities: () => state.identities,
      limitsPlan: (plan) => void state.plans.push(plan),
      brief: (brief) => void state.briefs.push(brief),
      works: () => state.works,
      gitFound: () => state.gitFound,
      consents: () => state.consents,
      moves,
      ...(services === undefined ? {} : { services }),
      log: (line) => log.push(line),
    })
    const end: MachineEnd = new MachineEnd({
      transport: wire,
      store: machineStore,
      host: 'example-host',
      concurrent: true,
      snapshot: () => runner.snapshot(),
      command: (command) => {
        ran.push(command)
        return runner.command(command)
      },
      log: (line) => log.push(line),
    })
    return { runner, end, moves }
  }
  return { hub, hubStore, machineStore, wire, remote, port: remote.port(), state, local, log, snapshots, notes, hubMail, journal, ran, boot, id, assignments, moved, liveElsewhere, queries, held: () => kept }
}
