import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { listenOf, mcpPortOf } from './config.js'
import { stopOnSignals } from './diagnostics/stop.js'
import { runGit } from './git/run.js'
import { DatabaseMachineStore, MACHINE_DIR, runMachineDatabase, storedHub } from './link/machine-store.js'
import { httpsTransport } from './link/machine-transport.js'
import { httpsTabs } from './link/pinned-tabs.js'
import { parseToken } from './link/protocol.js'
import { ROOTS_EVENT } from './link/roots.js'
import { httpsTunnels } from './link/tunnel.js'
import { newKey, removeControl, writeControl } from './machine/control.js'
import { keepLinkRoots } from './machine/folders-cli.js'
import { HookReceiver } from './machine/hook-receiver.js'
import { cliOf, ProjectRoots, ROOTS_CHECK_MS } from './machine/roots.js'
import { home, inContainer, loadEnv, root, source, stateDirOf } from './locations.js'
import { machineAbout } from './machine/about.js'
import { sweptClis } from './machine/cli-report.js'
import { isOpenCode1 } from './opencode/move-places.js'
import { OPENCODE } from './opencode/name.js'
import type { HubBrief } from './machine/brief.js'
import { folderMarks } from './machine/marks.js'
import { MachineMemory } from './machine/memory.js'
import { machineValue } from './machine/state.js'
import { machineMarks, startMachineTally } from './machine/tally.js'
import { KEEP_WARM_TICK_MS } from './sessions/keepwarm.js'
import { Writes } from './storage/database.js'
import { readBuild, runningCommit, unfinishedBuild } from './updates/build.js'
import { headOf } from './updates/checkout.js'
import { serviceControl } from './updates/control.js'
import { DRAIN_MS, HubFollower } from './updates/follow.js'
import { UPDATE_FOLLOW } from './machine/services.js'
import { installed } from './updates/watcher.js'
import { CLI_CHECK_TICK_MS } from './service/cli-check.js'
import { SHUTDOWN_MS, WORK_TICK_MS } from './service/defaults.js'
import { assemblePollWorks } from './service/hub-bootstrap.js'
import { laterTell } from './service/machine-context.js'
import { assembleMachineHost, type MachineHost } from './service/machine-host.js'
import { CONTACT_EVERY_MS, contactKeeper, holdInstallation, keepPage, warmAheadOfStop } from './service/machine-process.js'
import { wireMachineSide, type MachineSide } from './service/machine-side.js'
import type { Inboxes } from './sessions/inboxes.js'
import { machinePermission } from './sessions/served.js'
import { machineTestRunGuard } from './sessions/test-run-guard.js'

// A machine of a hub elsewhere (`docs/machines/elsewhere.md`, "Machines elsewhere", BTN-1247): the machine's assembly and its end
// of the link over HTTPS, nothing of the hub — no state database, no page, no trackers, no Tally database: its Tally
// collector sends its rows to the hub (BTN-1280). `src/start.ts` loads this module instead of the service once `join`
// made the installation a machine.

const log = (line: string): void => console.log(line)
const stateDir = stateDirOf()
const held = await holdInstallation(stateDir)
if (!('release' in held)) {
  console.error(`machine: another process (pid ${held.pid}) runs this installation; this one starts nothing`)
  process.exit(1)
}
const writes = new Writes((text) => console.warn(text))
const machineDb = await runMachineDatabase(join(stateDir, MACHINE_DIR), writes, log)
const line = await storedHub(machineDb)
const token = line === undefined ? undefined : parseToken(line)
if (token === undefined) {
  console.error('machine: this installation keeps no connection to a hub; join one again (even-keel join <connection string>)')
  await machineDb.close()
  await held.release()
  process.exit(1)
}
// The hub names the machine at its invitation; the machine knows itself by its host, so a mark names that.
const marks = folderMarks(() => ({ machine: token.machine, name: hostname() }), process.env)
const roots = new ProjectRoots({
  db: machineDb,
  marks,
  changed: (view) => {
    try {
      keepLinkRoots(stateDir, view)
    } catch (error) {
      log(`machine: the folders of projects were not written for even-keel status: ${String(error)}`)
    }
    // Before the link is made nothing is told: the handshake's report has the list.
    void linked?.end.emit(ROOTS_EVENT, view).catch((error: unknown) => log(`machine: the folders of projects were not told to the hub: ${String(error)}`))
  },
})
const version = installed(root).version
const head = source === 'git' ? await headOf(root) : null
const build = readBuild(root)
const commit = runningCommit(head, build, !import.meta.url.endsWith('.ts'))
const tell = laterTell()
// There is no page here: the sessions' hooks ask this receiver at the page's port, and it carries them to the hub's page.
let linked: Pick<MachineSide, 'end' | 'hook'> | undefined
let accounts: (() => unknown) | undefined
let inboxes: Inboxes | undefined
let served: MachineHost | undefined
let machineWrites: Writes | undefined
await roots.check()
const controlKey = newKey()
const receiver = new HookReceiver({
  forward: async (request) => linked?.hook(request),
  account: () => accounts?.() ?? null,
  inbox: (sessionId, socket, token) => inboxes?.remember(sessionId, socket, token) ?? false,
  inboxWanted: (sessionId) => inboxes !== undefined && !inboxes.knows(sessionId),
  permission: machinePermission(() => served),
  testRun: machineTestRunGuard(() => served),
  unshownPages: async (sessionId, files) => (await served?.packages.unshownPages(sessionId, files)) ?? [],
  // The update process asks it ahead of the stop, as the hub's asks the hub's page (BTN-1888).
  warmAhead: warmAheadOfStop({
    keepWarm: () => served?.keepWarm,
    settled: async () => void (await Promise.all([machineWrites?.settled(), writes.settled()])),
    flushed: async () => linked?.end.flushed(),
    log,
  }),
  // `even-keel folders add` here, with the key of this run (BTN-2126).
  folders: {
    key: controlKey,
    add: async (folder) => {
      const added = await roots.add(folder)
      if ('added' in added) log(`machine: ${added.folder} is a folder of projects now, added on this machine`)
      return added
    },
  },
  log,
})
const hooks = await receiver.start(listenOf(process.env).port)
writeControl(stateDir, { port: hooks.port, key: controlKey })
// At a refusal of its API version, or when the hub asks, the machine moves itself to the hub's commit or version (BTN-1275, BTN-1609).
const follower = new HubFollower({
  root, home, stateDir, source, current: version, container: inContainer, control: () => serviceControl(root),
  warm: () => `http://${hooks.host}:${hooks.port}/api/updates/warm`,
  // The hub's ask is a command itself: the rest under way are done before the restart, so none is cut (BTN-1925).
  quiet: async () => linked?.end.drain(DRAIN_MS, (command) => command.type === UPDATE_FOLLOW) ?? true,
  resume: () => linked?.end.undrain(),
  log,
})
const { host, machine } = await assembleMachineHost({
  machineDb,
  stateDir,
  writes,
  env: process.env,
  envFile: loadEnv(),
  listen: () => receiver.address,
  mcpPort: () => mcpPortOf(process.env),
  tell,
  planFirst: true,
})
inboxes = machine.inboxes
served = host
machineWrites = machine.writes
// The hub's last brief: a machine without its hub moves the tasks it was given on it (BTN-1226).
const keptBrief = (await machineValue(machineDb, 'brief.kept')) as HubBrief | undefined
if (keptBrief !== undefined) machine.brief.keep(keptBrief)

const keepContact = contactKeeper(stateDir, log)
// The memory folders of the pool and of the folders bound to a project, as working copies through the link (BTN-1648).
const memory = new MachineMemory({
  brief: () => (machine.brief.held ? machine.brief.whole : undefined),
  globalDir: host.homes.global.dir,
  send: async (project, request) => linked?.end.git(project, request),
  linked: () => linked?.end.status().state === 'online',
  author: hostname(),
  configAuthor: token.machine,
  log,
})
let wasOnline = false
const side = wireMachineSide(machine, {
  transport: httpsTransport(token, { log }),
  store: new DatabaseMachineStore(machineDb),
  marks,
  about: async () => {
    const clis = () => sweptClis(host.runtimes, host.cliVersions)
    const about = await machineAbout({ evenKeel: version, ...roots.view, cli: cliOf({ source, root, container: inContainer }), commit, container: inContainer, git: runGit, home: homedir(), clis })
    const follow = follower.view()
    const own = host.cliVersions.installedOf(OPENCODE)
    return { ...about, ...(isOpenCode1(own) && { openCode1: own! }), ...(follower.unfinished && { unfinished: true as const }), ...(follow !== undefined && { follow }) }
  },
  versionRefused: (refusal) => void follower.refused(refusal).catch((error: unknown) => log(`link: the move to the hub's version failed: ${String(error)}`)),
  update: { follow: (build, force) => follower.asked(build, force) },
  roots: {
    setMain: (folder) => roots.setMain(folder),
    remove: (folder) => roots.remove(folder),
  },
  changed: (end) => {
    const online = end.status().state === 'online'
    keepContact(online, end.contact())
    if (online && !wasOnline) {
      void memory.online()
      // A join writes the link file anew, and the brief after it may be the one kept from before, so `briefed` is silent.
      if (machine.brief.held) keepPage(stateDir, machine.brief.whole.page, log)
    }
    wasOnline = online
  },
  briefed: () => {
    keepPage(stateDir, machine.brief.whole.page, log)
    void memory.apply()
  },
  tabs: httpsTabs(token),
  tunnels: httpsTunnels(token),
  alone: true,
  log,
})
linked = side
accounts = () => machine.account.view
const contact = setInterval(() => keepContact(side.end.status().state === 'online', side.end.contact()), CONTACT_EVERY_MS)
contact.unref()
setInterval(() => void roots.check().catch((error: unknown) => log(`machine: the folders of projects were not checked: ${String(error)}`)), ROOTS_CHECK_MS).unref()

// What the hub's own machine starts in `lifecycle.start` and `startTicks`, without the hub's parts.
host.monitor.start()
void host.owners.scan()
host.limits.start()
host.cliVersions.start()
host.modelsDev.start()
host.cliCopies.resume()
void host.openCodeMove.resume().catch((error: unknown) => console.warn(`opencode: ${String(error)}`))
host.account.start()
host.vscode.start()
void host.packages.start().catch((error: unknown) => console.warn(`packages: ${String(error)}`))
setInterval(() => void host.keepWarm.check(), KEEP_WARM_TICK_MS).unref()
setInterval(() => void host.cliChecks.check(), CLI_CHECK_TICK_MS).unref()
const pollWorks = assemblePollWorks(machine)
setInterval(pollWorks, WORK_TICK_MS).unref()

// On the brief kept from before as well: what hand sessions wrote while Even Keel was not running is committed now.
await memory.start().catch((error: unknown) => log(`memory: the working copies did not start: ${String(error)}`))
await side.end.settleMarks()
// Before the link: a hub's move that comes at once must find the moves made without it read back.
await side.moves.start()
side.checkouts.start()
// Before the link: the first report names the build cut off, and no command is taken only to be cut by the restart.
if (head !== null && unfinishedBuild(build, head)) await follower.finish(head).catch((error: unknown) => log(`machine: the build cut off is not finished: ${String(error)}`))
await side.end.start()
log(`machine: connecting to the hub ${token.hub} as machine ${token.machine}`)
// The hub's servers are reached over the link once the first connection may have brought the brief that names them.
let tally: { stop(): void } | undefined
void side.online.then(() => {
  log('machine: the hub took the first snapshot')
  side.throughHub()
  pollWorks()
  tally = startMachineTally({ homes: () => host.homes.all(), marks: machineMarks(machineDb), send: (rows) => side.end.tally(rows), log })
})

stopOnSignals(async () => {
  clearInterval(contact)
  tally?.stop()
  side.moves.stop()
  side.checkouts.stop()
  host.cliChecks.stop()
  await memory.stop()
  await Promise.allSettled([host.packages.close(), machine.writes.settled(), writes.settled()])
  await side.end.flushed().catch(() => {})
  side.end.stop()
  removeControl(stateDir)
  await receiver.close()
  await machineDb.close()
  await held.release()
}, SHUTDOWN_MS)
// The ticks above are unref'd and the link may be down: this keeps the process until a stop signal.
setInterval(() => {}, 1 << 30)
