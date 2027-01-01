import { fail, notice } from '../../../src/notice/notice.js'
import { REQUEST_MS } from '../../../src/link/protocol.js'
import { installCommand } from '../../../src/agent/install-command.js'
import { FAKE_INSTALL_OUTPUT } from './fakeCliCopies.js'
import { fakeHeldKey } from './fakeAccounts.js'
import { FakeMachineAccounts } from './fakeMachineAccounts.js'
import { MACHINE_PALETTE, machineColors } from '../../../src/link/colors.js'
import { JOIN_KIND, type JoinRequest } from '../../../src/jobs/model.js'
import { taskRun } from '../../../src/sessions/runs.js'
import type { TokenAsk } from '../../../src/account/model.js'
import type { AddressState, FolderProbe, GitSource, StateTooLarge } from '../../../src/link/view.js'
import type { EvenKeelState, JobStep, MachineAbout, MachineAccount, MachineCard, MachineInvite, MachineKind, MachinePage, MachineProject, MachineRequest, MachineSignIn, MachineView, PoolMachine, ProjectPool, StepJob } from '../../../src/state.js'
import { goKeyExpired, signInBroken } from '../../../src/limits/usage.js'
import { COPILOT } from '../../../src/copilot/name.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import { localDay } from '../stats/period.js'
import { fakePlaces } from './fakePlaces.js'
import type { FakePlaceOf } from './fakeProjects.js'
import { fakeRootViews, laptopRoots, outsideRoots, rootsAfter, WORK_ROOT } from './fakeRoots.js'

/** A string issued in `dev:fake` is joined with this much later (BTN-1056). */
const JOIN_MS = 3_000
const INVITE_MS = 30 * 60_000
/** The link's API and the commit of the fake hub (BTN-1609): only what the page compares. */
const FAKE_API = 21
const FAKE_HUB_COMMIT = '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432'
/** The hub's address for machines in `dev:fake`, as `even-keel join` takes it (BTN-1620). */
const FAKE_HUB_ADDRESS = 'even-keel.example.ts.net'
const FAKE_UPDATE_MS = 4_000
/** `?machines=pooled`: an author and a folder too long for one line of the machine's panel (BTN-1564). */
const LONG_GIT = { name: 'Johnathan Alexander Doe-Example', email: 'johnathan.alexander.doe-example@long-subdomain.example.com' }
const LONG_ROOT = '/home/example/projects/a-rather-long-folder-for-the-example-laptop'

const about = (host: string, patch: Partial<MachineAbout> = {}): MachineAbout => ({
  host, os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: { claude: '2.1.322', codex: null, opencode: null, copilot: null }, gitUser: true,
  gitName: 'John Doe', gitEmail: 'john.doe@example.com', root: '/home/example/projects', ...patch,
  ...(patch.root !== null && !('roots' in patch) && { roots: [{ folder: patch.root ?? '/home/example/projects' }], cli: patch.cli ?? 'even-keel' }),
})

/** A machine older than the list of folders (BTN-2126): it reports one, and no command that adds another. */
const ONE_ROOT: Partial<MachineAbout> = { roots: undefined, cli: undefined }

/**
 * The machines elsewhere of `dev:fake` for the window that adds one (BTN-1056): with `?machines=…` the two of
 * `fakeMachineSignIns` are joined already (`?addMachine=machine-1` opens the laptop's step); a string issued joins
 * `JOIN_MS` later as a server named by its host when no name was given.
 */
export class FakeNetwork {
  private machines: MachineView[] = []
  private readonly listeners = new Set<() => void>()
  /** The folders whose missing remotes "Add remotes" added (BTN-1806). */
  private readonly completed = new Set<string>()
  /** The pools of the projects (BTN-1271), by project: the own machine's row comes in on the first read. */
  private readonly pools = new Map<string, PoolMachine[]>()

  /** `repoOf` — a project's folder here, the own machine's row of its pool. */
  constructor(private mode: string | null, private readonly repoOf: (project: string) => string = () => '') {
    this.become(mode)
  }

  /** The machines of another `?machines=` mode, for the readers to see on their next read (`?then=`, BTN-2236). */
  become(mode: string | null): void {
    this.mode = mode
    this.held = mode === 'taken'
    this.machines = []
    if (mode === null) return
    const joined = (id: string, name: string, report: MachineAbout, online: boolean): MachineView => ({
      id, name, createdAt: Date.now() - 86_400_000, revokedAt: null, inviteExpires: null, joinedAt: Date.now() - 86_000_000, host: report.host, about: report, online, projects: [], taken: [],
    })
    // `version`: the laptop runs another version on the hub's protocol, it works and offers "Update" (BTN-1609);
    // `protocol`: another API, refused at the handshake; `follow`: refused too, and its update to the hub's commit failed
    // (BTN-1275); `container`: the laptop runs in a container, an older image the hub refused (BTN-1440); `pooled`: the
    // laptop is in every project's pool, with a long commit author and folder (BTN-1564); `pooledOff`: the same, the
    // laptop off in the first project's pool (BTN-1562); `tooLarge`: the laptop's state is over the link's limit (BTN-1560);
    // `unfinished`: it runs the hub's commit, its update was cut off before the end of the build (BTN-2439);
    // `streamHeld`: a proxy holds the laptop's stream back, so it is offline for work (BTN-1844). The laptop has three
    // folders of projects (BTN-2126), one in a container, and in `version` and `protocol` it is older than the list.
    const laptop: Partial<MachineAbout> =
      mode === 'nocli' ? { agents: {} }
      : mode === 'nocliBox' ? { agents: {}, container: true, cli: 'docker compose exec machine even-keel' }
      : this.pooled ? { gitName: LONG_GIT.name, gitEmail: LONG_GIT.email, root: LONG_ROOT, roots: laptopRoots(LONG_ROOT), cli: 'even-keel' }
      : mode === 'version' ? { evenKeel: '0.3.9', api: FAKE_API, ...ONE_ROOT }
      : mode === 'protocol' ? { evenKeel: '0.3.9', api: FAKE_API - 1, ...ONE_ROOT }
      : mode === 'container' ? { evenKeel: '0.3.9', api: FAKE_API - 1, container: true, root: '/home/node/.local/share/even-keel/projects', follow: { to: '0.4.0', stuck: 'manual' } }
      : mode === 'follow' ? { api: FAKE_API - 1, commit: '4b1d2c3e5f60718293a4b5c6d7e8f90123456789', follow: { to: FAKE_HUB_COMMIT, stuck: 'failed' } }
      : mode === 'unfinished' ? { api: FAKE_API, commit: FAKE_HUB_COMMIT, unfinished: true }
      : mode === 'tooLarge' || mode === 'streamHeld' ? {}
      : { gitUser: false, gitName: undefined, roots: laptopRoots('/home/example/projects'), cli: 'even-keel' }
    this.machines = [
      joined('machine-1', 'Example laptop', about('example-laptop', laptop), !['offline', 'follow', 'container', 'protocol', 'streamHeld'].includes(mode)),
      joined('machine-2', 'Example desktop', about('example-desktop', { os: 'win32 10.0.26200', agents: { claude: '2.1.322', codex: '0.98.0' }, root: 'D:/Projects', cli: 'node "D:/even-keel/dist/src/cli.js"' }), true),
    ]
    // The wizard's block (BTN-1297) shows each state of a row: a third machine, off the link.
    if (mode === 'signIn') this.machines.push(joined('machine-3', 'Example mini', about('example-mini', { os: 'darwin 24.1.0' }), false))
  }

  on(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The answer of a machines query; `undefined` — not one of them. */
  query(name: string, body: Record<string, unknown>): unknown {
    if (name === 'machines/list') return this.machines.map((machine) => ({ ...machine }))
    if (name === 'machines/pool') return this.poolOf(String(body.project))
    if (name === 'machines/folder') {
      const folder = String(body.folder)
      // A path with `outside` is in none of the machine's folders of projects (BTN-2126).
      if (folder.includes('outside')) return { state: 'taken', notice: outsideRoots(folder, this.aboutOf(String(body.machine))) } satisfies FolderProbe
      return folderProbe(folder, String(body.remote ?? body.project ?? ''), this.completed.has(folder))
    }
    if (name === 'machines/source') {
      return body.project === undefined ? this.draftSourceOf(String(body.from), String(body.folder), String(body.branch)) : this.sourceOf(String(body.project))
    }
    if (name === 'machines/address') return { state: addressState(String(body.url)) }
    if (name !== 'machines/invite') return undefined
    const id = `machine-${this.machines.length + 1}`
    const given = String(body.name ?? '').trim()
    this.machines = this.machines.filter((machine) => machine.joinedAt !== null)
    this.machines.push({ id, name: given, createdAt: Date.now(), revokedAt: null, inviteExpires: Date.now() + INVITE_MS, joinedAt: null, host: null, about: null, online: false, projects: [], taken: [] })
    if (typeof body.color === 'string') this.colors.set(id, body.color)
    setTimeout(() => {
      const report = about('example-server', { agents: { claude: '2.1.322' } })
      this.machines = this.machines.map((machine) =>
        machine.id === id ? { ...machine, name: machine.name || report.host, joinedAt: Date.now(), inviteExpires: null, host: report.host, about: report, online: true } : machine,
      )
      for (const listener of this.listeners) listener()
    }, JOIN_MS)
    const line = `ek1_${btoa(id).replace(/=+$/, '')}example`
    const join = (what: string) => ({ command: `npx even-keel@0.4.0 install --machine ${what}`, docker: { env: 'EVEN_KEEL_IMAGE_TAG=0.4.0', join: `docker compose run --rm machine even-keel join ${what}` } })
    const address = String(body.address ?? '').trim() || FAKE_HUB_ADDRESS
    return { line, machine: id, expiresAt: Date.now() + INVITE_MS, ...join(line), byAddress: join(address) } satisfies MachineInvite
  }

  /** "Admit" of a request (BTN-1620): it leaves the state and its machine joins `JOIN_MS` later, named by its host. */
  admit(state: EvenKeelState, request: string): { state: EvenKeelState; machine: string } {
    const asked = state.machineRequests?.find((each) => each.id === request)
    if (asked === undefined) throw fail('machines.requestGone', {})
    const id = `machine-${this.machines.length + 1}`
    this.machines.push({ id, name: '', createdAt: Date.now(), revokedAt: null, inviteExpires: null, joinedAt: null, host: null, about: null, online: false, projects: [], taken: [] })
    setTimeout(() => {
      const report = asked.about
      this.machines = this.machines.map((machine) => (machine.id === id ? { ...machine, name: report.host, joinedAt: Date.now(), host: report.host, about: report, online: true } : machine))
      this.changed()
    }, JOIN_MS)
    return { state: { ...state, machineRequests: state.machineRequests!.filter((each) => each !== asked) }, machine: id }
  }

  private aboutOf(id: string): MachineAbout | null {
    return this.machines.find((machine) => machine.id === id)?.about ?? null
  }

  private rows(project: string): PoolMachine[] {
    const own: PoolMachine = { id: OWN, name: OWN_NAME, own: true, online: true, folder: this.repoOf(project), enabled: true, settings: {}, afterGreen: [] }
    const laptop: PoolMachine = { id: 'machine-1', name: 'Example laptop', own: false, online: true, folder: `${project === 'XYZ' ? WORK_ROOT : LONG_ROOT}/${folderName(this.repoOf(project))}`, enabled: true, settings: {}, afterGreen: [] }
    // `pooledCommands` (BTN-1553): the laptop runs its own commands after a green main, the desktop none.
    const desktop: PoolMachine = { id: 'machine-2', name: 'Example desktop', own: false, online: true, folder: `D:/Projects/${folderName(this.repoOf(project))}`, enabled: true, settings: { afterGreenOff: true }, afterGreen: [] }
    const commands: PoolMachine = { ...laptop, settings: { afterGreen: OWN_AFTER_GREEN } }
    const rows = this.pools.get(project) ?? (this.away ? [{ ...own, enabled: false }, laptop] : this.mode === 'pooledCommands' ? [own, commands, desktop] : this.pooled ? [own, laptop] : [own])
    this.pools.set(project, rows)
    return rows
  }

  /** `?machines=tooLarge` (BTN-1560): the laptop's snapshot of 9.4 MB does not reach the hub. */
  private get tooLarge(): { stateTooLarge?: StateTooLarge } {
    return this.mode === 'tooLarge' ? { stateTooLarge: { bytes: 9_856_000, since: Date.now() - 600_000 } } : {}
  }

  /** `?machines=streamHeld` (BTN-1844): a proxy has held the laptop's stream back for ten minutes. */
  private get streamHeld(): { streamHeld?: number } {
    return this.mode === 'streamHeld' ? { streamHeld: Date.now() - 600_000 } : {}
  }

  private get pooled(): boolean {
    return this.mode === 'pooled' || this.mode === 'pooledOff' || this.mode === 'pooledCommands'
  }

  private poolOf(project: string): ProjectPool {
    const machines = this.rows(project)
    const others = this.machines
      .filter((machine) => machine.joinedAt !== null && machine.revokedAt === null && !machines.some((row) => row.id === machine.id))
      .map((machine) => {
        const root = machine.about?.root ?? '/home/example/projects'
        const roots = machine.about?.roots
        return { id: machine.id, name: machine.name, own: false, online: machine.online, folder: `${root}/${folderName(this.repoOf(project))}`, root, ...(roots !== undefined && { roots }) }
      })
    const rows = machines.map((row) => ({ ...row, afterGreen: row.settings.afterGreenOff === true ? [] : (row.settings.afterGreen ?? FAKE_COMMANDS.afterGreen) }))
    const home = this.homeOf(project)
    return { machines: rows, others, servers: FAKE_SERVERS, commands: FAKE_COMMANDS, ...(home !== undefined && { home }) }
  }

  /** `?machines=home…` (BTN-2466): the hub has no folder of any project, the laptop has them. */
  private get away(): boolean {
    return this.mode?.startsWith('home') === true
  }

  /** The projects the hub got a folder of through its window (BTN-2726). */
  private readonly hubFolders = new Set<string>()

  private homeOf(project: string): ProjectPool['home'] {
    const laptop = this.away && !this.hubFolders.has(project) ? this.rows(project).find((row) => !row.own) : undefined
    return laptop && { id: laptop.id, name: laptop.name, folder: laptop.folder }
  }

  /**
   * What the git server holds of a project (BTN-2726): `homeAway` has no address, `homeNotPushed` an address without the
   * main branch, `homeOffline` the laptop off the link; `homeReady` and any other mode the project there.
   */
  private sourceOf(project: string): GitSource {
    const home = this.homeOf(project)
    const said = { from: home?.name ?? OWN_NAME, branch: 'main' }
    if (this.mode === 'homeOffline') return { ...said, state: 'unreachable', notice: notice('pool.offline', { name: said.from }) }
    if (this.mode === 'homeAway') return { ...said, state: 'noRemote' }
    return { ...said, state: this.mode === 'homeNotPushed' ? 'notPushed' : 'ready', address: 'ssh://git@git.example.com:2222/acme/abc.git' }
  }

  /**
   * The same of the wizard's folder with an address (BTN-2728): a path with `notpushed` lacks the main branch there, one
   * with `offline` has its machine off the link.
   */
  private draftSourceOf(from: string, folder: string, branch: string): GitSource {
    const said = { from: this.machines.find((machine) => machine.id === from)?.name ?? OWN_NAME, branch }
    if (folder.includes('offline')) return { ...said, state: 'unreachable', notice: notice('pool.offline', { name: said.from }) }
    const address = `https://git.example.com/acme/${folder.split(/[\\/]/).pop()}.git`
    return { ...said, state: folder.includes('notpushed') ? 'notPushed' : 'ready', address }
  }

  /** Tells the page's machine readers to read again, as a machine's new snapshot does. */
  changed(): void {
    for (const listener of this.listeners) listener()
  }

  /** The colours picked on the machines' pages and their capacities (BTN-1272), by machine. */
  private readonly colors = new Map<string, string | null>()
  private readonly capacities = new Map<string, number>()
  /** The git authors set from the page's window (BTN-1503), by machine. */
  private readonly identities = new Map<string, { name: string; email: string }>()
  /** The hub's build each machine took at "Update" and moves to (BTN-1609). */
  private readonly moving = new Map<string, string>()
  /** The folders bound to other projects' memory (BTN-1648), by machine; the laptop starts with one. */
  private readonly memory = new Map<string, NonNullable<MachinePage['memory']>>()
  /** The machines with "Own configuration" on (BTN-1745). */
  private readonly ownConfigs = new Set<string>()
  /** With `?machines=taken` (BTN-1262), the laptop's first project's folder is held by a gone machine's mark until taken over. */
  private held!: boolean
  /** What the row menus of the machines' views changed there (BTN-1584). */
  readonly accounts = new FakeMachineAccounts(() => this.changed())

  /** Each machine of `names` with its colour, the picked one or the palette's by its place. */
  colorsOf(names: Record<string, string>): Record<string, string> {
    return machineColors(Object.keys(names).map((id) => ({ id, color: this.colors.get(id) ?? null })))
  }

  /**
   * Where the wizard's field is read on the machine elsewhere `id` (BTN-2092): its system and its projects folder, the
   * one picked in the draft (`mainRoot`) or the main one; `outside` refuses a path in none of them (BTN-2126).
   */
  placeOf(id: string, mainRoot?: string): FakePlaceOf | undefined {
    const about = this.aboutOf(id)
    if (about === null) return undefined
    const platform = about.os.split(' ')[0] as NodeJS.Platform
    return { platform, dir: mainRoot ?? about.root ?? (platform === 'win32' ? 'C:/Projects' : '/home/example/projects'), outside: (folder) => outsideRoots(folder, about) }
  }

  /**
   * The header panel's cards of the state's machines (BTN-1051), one lamp of each kind: the own one runs every
   * project; the laptop has git without a name (`?machines=nocli` — with one), off the link two hours ago with
   * `?machines=offline`; the desktop's Claude accounts are at a limit till 18:40 with `?machines=limit`.
   */
  cards(state: EvenKeelState): MachineCard[] {
    const names = state.machineNames ?? {}
    const colors = this.colorsOf(names)
    const own = state.ownMachine ?? OWN
    const until = new Date()
    until.setHours(18, 40, 0, 0)
    if (until.getTime() < Date.now()) until.setDate(until.getDate() + 1)
    const ids = [own, ...Object.keys(names).filter((id) => id !== own)]
    return ids.map((id): MachineCard => {
      const online = id === own || (this.machines.find((machine) => machine.id === id)?.online ?? true)
      const report = id === own ? undefined : this.machines.find((machine) => machine.id === id)?.about ?? undefined
      // A card lists only the projects whose pool has the machine, as the server's does; the first project has every one.
      const pooled = state.projects
        .map((project, index) => {
          const row = this.pools.get(project)?.find((each) => each.id === id)
          const always = id === own || index === 0 || id === 'srv'
          // machine-1 lacks the first project's packages, as its page says: one to finish and the tracker's server (BTN-1300).
          const held = id === 'machine-1' && index === 0
          return {
            project,
            member: always || row !== undefined,
            enabled: always || row?.enabled === true,
            packagesBlocked: held,
            packagesUnready: held ? ['forgejo'] : [],
            trackerMissing: held ? 'huly' : null,
          }
        })
        .filter((each) => each.member)
        .map(({ member: _, ...each }) => each)
      return {
        id, name: names[id] ?? id, color: colors[id]!, own: id === own, online,
        offlineSince: online ? null : Date.now() - 2 * 3_600_000,
        ...this.cardGit(id),
        agents: this.agentsOf(state, id, id === own),
        limitedUntil: id === 'machine-2' && this.mode === 'limit' ? { claude: until.toISOString() } : {},
        projects: pooled,
        ...this.editedAccounts(this.cardAccounts(state, id, id === own, until), id, id === own),
        ...(report !== undefined && report.api !== undefined && report.api !== FAKE_API && { otherBuild: report.evenKeel }),
        ...(id === 'machine-1' && this.tooLarge),
        ...(id === 'machine-1' && this.streamHeld),
      }
    })
  }

  /** A machine elsewhere's accounts with its row menus' changes; the own one's are the hub's. */
  private editedAccounts(held: Pick<MachineCard, 'accounts' | 'active'>, id: string, own: boolean): Pick<MachineCard, 'accounts' | 'active' | 'apps'> {
    return own ? held : { ...held, ...this.accounts.apply(id, held.accounts) }
  }

  /** The laptop's git has no name (`?machines=nocli` — it has, `pooled` — a long one), until the page's window sets one (BTN-1503). */
  private cardGit(id: string): Pick<MachineCard, 'gitUser' | 'gitName' | 'gitEmail'> {
    const set = this.identities.get(id)
    if (set !== undefined) return { gitUser: true, gitName: set.name, gitEmail: set.email }
    if (id === 'machine-1' && this.pooled) return { gitUser: true, gitName: LONG_GIT.name, gitEmail: LONG_GIT.email }
    if (id === 'machine-1' && this.mode !== 'nocli') return { gitUser: false }
    return { gitUser: true, gitName: 'John Doe', gitEmail: 'john.doe@example.com' }
  }

  /** The agents a machine has a signed-in account of: with `?machines=signIn` a machine elsewhere's are those its sign-ins posted. */
  private agentsOf(state: EvenKeelState, id: string, own: boolean): string[] {
    const posted = own || this.mode !== 'signIn' ? undefined : state.machineSignIns?.find((each) => each.machine === id)
    if (posted !== undefined) return [...new Set(posted.accounts.filter((each) => each.signedIn).map((each) => each.agent))]
    return own || id === 'machine-2' ? ['claude', 'codex'] : ['claude']
  }

  /**
   * The own machine's are the state's; the laptop is signed out of the second; the desktop's Claude is spent with `limit`.
   * With `?machines=…` a machine's are those its sign-ins posted (BTN-1302: the laptop has none).
   */
  private cardAccounts(state: EvenKeelState, id: string, own: boolean, until: Date): Pick<MachineCard, 'accounts' | 'active'> {
    const posted = own ? undefined : state.machineSignIns?.find((each) => each.machine === id)
    if (posted !== undefined) {
      const accounts = posted.accounts.map((each) => {
        const hub = state.account.accounts.find((entry) => entry.agent === each.agent && entry.key === each.key)
        // OpenCode and Copilot have the hub folder's own windows or none; another agent's key has none.
        const read = each.agent === OPENCODE || each.agent === COPILOT ? hub?.limits ?? null : each.paysPerToken ? null : state.limits
        return {
          ...each, name: null, limits: each.signedIn && !signInBroken(each.usage) && !goKeyExpired(each.usage) ? read : null,
          ...(hub?.cloud !== undefined ? { cloud: hub.cloud } : each.paysPerToken && { apiKey: true as const }),
        }
      })
      return { accounts, active: accounts.find((each) => each.signedIn)?.key ?? null }
    }
    const spent = { fiveHour: { usedPercentage: 100, resetsAt: until.toISOString() }, sevenDay: null, updatedAt: new Date().toISOString(), source: 'usage' } as unknown as NonNullable<EvenKeelState['limits']>
    const accounts = state.account.accounts.map((entry, index) => {
      const signedIn = own ? entry.status?.loggedIn === true : !(id === 'machine-1' && index > 0)
      const limits = own ? entry.limits : !signedIn ? null : id === 'machine-2' && this.mode === 'limit' && entry.agent === 'claude' ? spent : state.limits
      return { key: entry.key, agent: entry.agent, email: entry.status?.email ?? null, name: entry.name, signedIn, limits }
    })
    return { accounts, active: state.account.active }
  }

  /**
   * The page of a machine of the state's `machineNames` (BTN-1272): the own one reports Windows and runs the state's
   * sessions; the laptop is not signed in to the second account and the first project's packages are not ready there.
   */
  page(id: string, state: EvenKeelState): MachinePage | undefined {
    const names = state.machineNames ?? {}
    const name = names[id]
    if (name === undefined) return undefined
    const own = id === OWN
    const view = this.machines.find((machine) => machine.id === id)
    const told = own ? about('workstation', { os: 'win32 10.0.26200', root: null, agents: { claude: '2.1.322', codex: '0.98.0', opencode: null, copilot: null } }) : (view?.about ?? about(name.toLowerCase().replace(/\W+/g, '-')))
    const set = this.identities.get(id)
    const report = set === undefined ? told : { ...told, gitUser: true, gitName: set.name, gitEmail: set.email }
    // A machine elsewhere's missing CLIs are its panel's, as the hub's mirror has them.
    const panel = own ? undefined : state.machineSignIns?.find((each) => each.machine === id)
    const pools = (project: string) => (own || this.pooled ? this.rows(project) : this.pools.get(project))
    const pooled = state.projects.filter((project) => own || pools(project)?.some((row) => row.id === id) || view?.projects.includes(project) || project === state.projects[0])
    const projects: MachineProject[] = pooled.map((project, index) => {
      const row = pools(project)?.find((each) => each.id === id)
      return {
        project,
        // Another main folder moves no project: the first of the list is the one it was joined with.
        folder: row?.folder ?? `${report.roots?.[0]?.folder ?? report.root ?? '/home/example/projects'}/${folderName(this.repoOf(project))}`,
        enabled: (row?.enabled ?? true) && !(this.mode === 'pooledOff' && id === 'machine-1' && index === 0),
        packagesBlocked: id === 'machine-1' && index === 0,
        packagesPause: null,
      }
    })
    const color = this.colors.get(id) ?? null
    return {
      id,
      name,
      own,
      online: own || (view?.online ?? true),
      joinedAt: own ? null : (view?.joinedAt ?? Date.now() - 86_000_000),
      about: report,
      hubVersion: '0.4.0',
      color: this.colorsOf(names)[id]!,
      picked: color !== null,
      palette: [...MACHINE_PALETTE],
      paletteColor: machineColors(Object.keys(names).map((each) => ({ id: each })))[id]!,
      capacity: this.capacities.get(id) ?? (own ? state.chain.parallel : 1),
      projects,
      missing: own ? [] : [...new Set([...(panel?.missing ?? []), ...Object.keys(report.agents).filter((agent) => report.agents[agent] === null)])],
      sessions: own ? state.sessions.filter((session) => session.lamp !== 'finished').map(({ task, sessionId, agent, model, lamp, cwd }) => ({ task, sessionId, agent, model, lamp, cwd })) : [],
      ...(id === 'machine-1' && this.tooLarge),
      ...(id === 'machine-1' && this.streamHeld),
      taken: id === 'machine-1' && this.held && pooled[0] !== undefined ? [{ project: pooled[0], machine: 'machine-0', name: 'Example old laptop' }] : [],
      ...(!own && this.buildOf(report, view?.online === true, id)),
      ...(!own && { memory: this.memory.get(id) ?? (id === 'machine-1' && state.projects.length > 0 ? [{ project: state.projects.at(-1)!, folder: '/home/example/hand/notes' }] : []) }),
      ownConfig: this.ownConfigs.has(id),
      ...(!own && { roots: fakeRootViews(report, projects) }),
    }
  }

  /** The laptop's build beside the fake hub's 0.4.0 (BTN-1609), as `machinePageControl` compares them. */
  private buildOf(report: MachineAbout, online: boolean, id: string): Pick<MachinePage, 'build'> {
    const hub = { evenKeel: '0.4.0', ...(report.commit !== undefined && { commit: FAKE_HUB_COMMIT }) }
    const protocol = report.api !== undefined && report.api !== FAKE_API
    if (!protocol && report.unfinished !== true && (report.commit !== undefined ? report.commit === FAKE_HUB_COMMIT : report.evenKeel === hub.evenKeel)) return {}
    const moving = this.moving.get(id)
    return { build: { gap: protocol ? 'protocol' : 'build', hub, hubApi: FAKE_API, update: !protocol && online && report.container !== true, ...(moving !== undefined && { moving }) } }
  }

  /**
   * The machines' commands; `false` — another command, or one whose job is the state's. `machines/connect` puts the machine into the
   * pool turned off and answers `false` too: its job is the state's, `fakeMachineCommand`.
   */
  command(name: string, body: Record<string, unknown>): boolean {
    if (name === 'machines/capacity') {
      this.capacities.set(String(body.machine), Number(body.capacity))
      this.changed()
      return true
    }
    if (name === 'machines/update') {
      // The laptop takes the hub's version and comes back on it a few seconds later (BTN-1609).
      const id = String(body.machine)
      this.moving.set(id, '0.4.0')
      this.changed()
      setTimeout(() => {
        this.moving.delete(id)
        this.machines = this.machines.map((machine) => (machine.id === id && machine.about !== null ? { ...machine, about: { ...machine.about, evenKeel: '0.4.0' } } : machine))
        this.changed()
      }, FAKE_UPDATE_MS)
      return true
    }
    if (name === 'machines/gitIdentity') {
      this.identities.set(String(body.machine), { name: String(body.name), email: String(body.email) })
      const set = { gitUser: true, gitName: String(body.name), gitEmail: String(body.email) }
      this.machines = this.machines.map((machine) => (machine.id === body.machine && machine.about !== null ? { ...machine, about: { ...machine.about, ...set } } : machine))
      this.changed()
      return true
    }
    if (name === 'machines/takeOver' && body.machine === 'machine-1' && this.held) {
      this.held = false
      this.changed()
      return true
    }
    if (name === 'machines/memory') {
      this.memory.set(String(body.machine), body.folders as NonNullable<MachinePage['memory']>)
      this.changed()
      return true
    }
    if (name === 'machines/mainFolder' || name === 'machines/removeFolder') {
      this.machines = this.machines.map((machine) => (machine.id === body.machine && machine.about !== null ? { ...machine, about: rootsAfter(machine.about, name, String(body.folder)) } : machine))
      this.changed()
      return true
    }
    if (name === 'machines/ownConfig') {
      if (body.on === true) this.ownConfigs.add(String(body.machine))
      else this.ownConfigs.delete(String(body.machine))
      this.changed()
      return true
    }
    if (name === 'machines/color') {
      this.colors.set(String(body.machine), typeof body.color === 'string' ? body.color : null)
      this.changed()
      return true
    }
    if (name === 'machines/enable') {
      const project = String(body.project)
      const home = this.homeOf(project)
      if (home !== undefined && body.machine === OWN && body.enabled === true) throw fail('pool.hubNoFolder', { name: home.name })
      this.pools.set(project, this.rows(project).map((row) => (row.id === body.machine ? { ...row, enabled: body.enabled === true } : row)))
      this.changed()
      return true
    }
    if (name === 'machines/settings') {
      const project = String(body.project)
      const settings = body.settings as PoolMachine['settings']
      this.pools.set(project, this.rows(project).map((row) => (row.id === body.machine && !row.own ? { ...row, settings } : row)))
      this.changed()
      return true
    }
    if (name === 'machines/remotes') {
      this.completed.add(String(body.folder))
      return true
    }
    if (name === 'machines/connect') {
      const project = String(body.project)
      const machine = this.machines.find((each) => each.id === body.machine)
      const rows = this.rows(project)
      if (body.machine === OWN && connectFailing(body) === undefined) {
        this.hubFolders.add(project)
        this.pools.set(project, rows.map((row) => (row.id === OWN ? { ...row, folder: String(body.folder), enabled: true } : row)))
      }
      if (machine !== undefined && !rows.some((row) => row.id === machine.id)) {
        const folder = String(body.folder ?? '').trim() || this.poolOf(project).others.find((each) => each.id === machine.id)?.folder || ''
        const settings = rows.find((row) => row.id === body.copyFrom)?.settings ?? {}
        // The fake's job fails on the laptop's push check: there the row stays off; elsewhere it is turned on.
        rows.push({ id: machine.id, name: machine.name, own: false, online: machine.online, folder, enabled: connectFailing(body) === undefined, settings: { ...settings }, afterGreen: [] })
      }
      this.changed()
      return false
    }
    if (name !== 'machines/join') return false
    // Its job is the state's (`fakeMachineCommand`); the projects the job connects show on the machine at once.
    const requests = (body.projects as JoinRequest[] | undefined) ?? []
    const failing = joinFailing(String(body.machine), requests)
    const projects = requests.map((each) => each.project).filter((project) => project !== failing)
    this.machines = this.machines.map((machine) => (machine.id === body.machine ? { ...machine, projects: [...new Set([...machine.projects, ...projects])] } : machine))
    this.changed()
    return false
  }
}

/**
 * The command lists and the stdio servers every project of `dev:fake` has, for a machine's own ones (BTN-994). The
 * commands after a green main and the files server's arguments run to several lines: an empty field grows by its
 * placeholder (BTN-1640).
 */
const FAKE_COMMANDS = {
  beforeStart: ['npm ci'],
  check: ['npm run typecheck', 'npm test'],
  afterGreen: ['npm run build', 'pwsh -NoProfile -File service/restart.ps1 -Name ExampleService -WaitSeconds 30', 'npm run badge -- --push'],
}
/** A machine's own commands after a green main in `?machines=pooledCommands`: the first too long for a line of the panel. */
const OWN_AFTER_GREEN = ['git -C "$HOME/example-run" pull -q --ff-only origin main && "$HOME/example-run/service/rebuild.sh" "$(git rev-parse HEAD)" >>"$HOME/example-run/logs/rebuild.log" 2>&1', 'npm run deploy']
const FAKE_SERVERS = [
  { package: 'files', server: 'files', command: 'npx', args: ['-y', 'example-files-mcp', '--root', '/home/example/shared', '--read-only', '--max-size', '10mb'] },
  // A package whose server is named apart from it: its name shows the server as a tag (BTN-1381).
  { package: 'tracker', server: 'issues', command: 'npx', args: ['-y', 'example-issues-mcp'] },
]

/** The hub's own machine in `dev:fake`, as `?machines=…` names it in `machineNames`. */
const OWN = 'pc'
const OWN_NAME = 'Workstation'

/** The machine names of `?machines=…`: the hub's own and the two machines elsewhere, so the project's "Machines" shows. */
export const FAKE_MACHINE_NAMES: Record<string, string> = { [OWN]: OWN_NAME, 'machine-1': 'Example laptop', 'machine-2': 'Example desktop' }

/** `?machines=many` (BTN-1309): seven more machines elsewhere, ten with the hub's own. */
const MANY_NODES = [3, 4, 5, 6, 7, 8, 9]

/** The machine names of a `?machines=…` mode: `signIn` has a third machine elsewhere, off the link, for the wizard (BTN-1297). */
export const fakeMachineNames = (mode: string | null): Record<string, string> =>
  mode === 'many' ? { ...FAKE_MACHINE_NAMES, ...Object.fromEntries(MANY_NODES.map((node) => [`machine-${node}`, `Example node ${node}`])) }
  : mode === 'signIn' ? { ...FAKE_MACHINE_NAMES, 'machine-3': 'Example mini' }
  : mode === 'revoked' ? { ...FAKE_MACHINE_NAMES, ...Object.fromEntries(Object.keys(REVOKED_DAYS_AGO).map((id) => [id, FAKE_MACHINE_NAMES['machine-2']!])) }
  : FAKE_MACHINE_NAMES

/** `?machines=revoked` (BTN-2047): the desktop joined twice before, under the same name, each copy revoked so many days ago. */
const REVOKED_DAYS_AGO: Record<string, number> = { 'machine-8': 21, 'machine-9': 40 }

/** The live machines and the revoke times of `?machines=revoked`; nothing for another mode. */
export function fakeRevokedMachines(mode: string | null, now = Date.now()): Pick<EvenKeelState, 'liveMachines' | 'machineRevoked'> {
  if (mode !== 'revoked') return {}
  return {
    liveMachines: Object.keys(FAKE_MACHINE_NAMES),
    machineRevoked: Object.fromEntries(Object.entries(REVOKED_DAYS_AGO).map(([id, days]) => [id, now - days * 86_400_000])),
  }
}

/** The machines with sessions in a fake stats period: the live ones, and a revoked one up to its revoke day. */
export function fakePeriodMachines(state: EvenKeelState | null, from: string): string[] {
  const names = Object.keys(state?.machineNames ?? {})
  const live = state?.liveMachines ?? names
  const revoked = state?.machineRevoked ?? {}
  return names.filter((id) => live.includes(id) || (revoked[id] !== undefined && localDay(new Date(revoked[id]!)) >= from)).sort()
}

/**
 * The machines each project's pool has in the hub's state (`EvenKeelState.pools`) for `?machines=pooled` and
 * `pooledCommands`, as their pool rows: the laptop in every pool, the desktop too in `pooledCommands`.
 */
export function fakeMachinePools(projects: string[], mode: string | null): Record<string, string[]> | undefined {
  if (mode !== 'pooled' && mode !== 'pooledCommands') return undefined
  const machines = mode === 'pooledCommands' ? [OWN, 'machine-1', 'machine-2'] : [OWN, 'machine-1']
  return Object.fromEntries(projects.map((project) => [project, machines]))
}

/**
 * The wizard's probe of a folder on a machine (BTN-1297): a name with `clone` holds the project's clone, one with `taken`
 * another repository, any other is free. As if the hub had no repository of the project (BTN-1554): `moved-clone` a
 * clone taken as it is, with its note, `moved` any other name, refused with nothing to clone from. `partial-clone` — a
 * clone without the hub's `github` remote until "Add remotes" (BTN-1806) adds it.
 */
const folderProbe = (folder: string, remote: string, completed: boolean): FolderProbe =>
  folder.includes('partial-clone') && !completed
    ? { state: 'clone', notice: notice('pool.remotesMissing', { folder, names: 'github' }), missing: [{ name: 'github', url: 'https://github.com/example/abc.git' }] }
  : folder.includes('moved-clone') ? { state: 'clone', notice: notice('pool.hubNoRepositoryTaken', { folder }) }
  : folder.includes('moved') ? { state: 'taken', notice: notice('pool.hubNoRepository', { repo: 'C:/Projects/abc' }) }
  : folder.includes('clone') ? { state: 'clone' } : folder.includes('taken') ? { state: 'taken', notice: notice('pool.foreignRepo', { folder, remote }) } : { state: 'free' }

/**
 * What the fake machines' icons show (BTN-1595), as their reports say: the hub's Workstation and the desktop on
 * Windows, the laptop on Linux, the mini a Mac, the home server Linux in Docker; any other a Linux.
 */
const FAKE_KINDS: Record<string, MachineKind> = {
  [OWN]: { platform: 'win32' },
  'machine-2': { platform: 'win32' },
  'machine-3': { platform: 'darwin' },
  srv: { platform: 'linux', container: true },
}

/** The state's machine colours, kinds and own machine where `dev:fake` has several machines (BTN-1272): the palette's, `pc` own. */
export const fakeMachineColors = (names: Record<string, string>): Pick<EvenKeelState, 'machineColors' | 'machineKinds' | 'ownMachine'> => ({
  machineColors: machineColors(Object.keys(names).map((id) => ({ id }))),
  machineKinds: Object.fromEntries(Object.keys(names).map((id) => [id, FAKE_KINDS[id] ?? { platform: 'linux' }])),
  ownMachine: OWN,
})

/**
 * `?chain=machinePackages|machineGateway|machineOld` (BTN-1524): the first project's lane went to the laptop and waits
 * there — for docs, which does not answer, and forgejo, still starting; for the laptop's MCP gateway; for packages an
 * older laptop only says are not ready. The hub's own set is fine. `?chain=machineLimits` (BTN-1521): the lane there
 * waits for the first limits poll of the laptop's account, the next one in 4 minutes.
 */
export function fakeMachineLaneWait(state: EvenKeelState, mode: string): void {
  if (mode === 'pins') return fakePins(state)
  if (fakePlaces(state, mode)) return
  type Lane = NonNullable<(typeof state.chain.active)[number]>
  const lane = state.chain.active[0]
  const waits: Record<string, Partial<Lane>> = {
    machinePackages: { packagesWait: { machine: 'machine-1', packages: [{ name: 'docs', problems: [{ kind: 'noResponse', servers: ['docs'] }] }, { name: 'forgejo', problems: [{ kind: 'probing' }] }] } },
    machineGateway: { packagesWait: { machine: 'machine-1', gateway: true, packages: [] } },
    machineOld: { packagesWait: { machine: 'machine-1', packages: [] } },
    machineLimits: { limitsWait: { account: 'laptop', next: new Date(Date.now() + 4 * 60_000).toISOString() } },
  }
  const wait = waits[mode]
  if (lane === undefined || wait === undefined) return
  state.machineNames = { ...FAKE_MACHINE_NAMES, ...state.machineNames }
  Object.assign(state, fakeMachineColors(state.machineNames))
  state.chain.active = [{ ...lane, machine: 'machine-1', current: null, ...wait }, ...state.chain.active.slice(1)]
}

/**
 * `?chain=pins` (BTN-1623): the first project's pool is the three machines and a mini turned off (BTN-2424), and five of its
 * queued tasks are pinned — ABC-6 to the laptop, free, ABC-7 to the laptop, busy, ABC-8 to the desktop, off the link,
 * ABC-9 to a machine revoked, ABC-11 to the mini.
 */
function fakePins(state: EvenKeelState): void {
  state.machineNames = { ...FAKE_MACHINE_NAMES, 'machine-3': 'Example mini', 'machine-9': 'Old tower', ...state.machineNames }
  Object.assign(state, fakeMachineColors(state.machineNames))
  state.liveMachines = [...Object.keys(FAKE_MACHINE_NAMES), 'machine-3']
  state.pools = { ABC: Object.keys(FAKE_MACHINE_NAMES) }
  state.projectMachines = { ABC: [...state.pools['ABC']!, 'machine-3'] }
  const pin = (machine: string) => taskRun({ machines: [machine] })
  state.runs = { ...state.runs, ABC: { ...state.runs['ABC'], 'ABC-6': pin('machine-1'), 'ABC-7': pin('machine-1'), 'ABC-8': pin('machine-2'), 'ABC-9': pin('machine-9'), 'ABC-11': pin('machine-3') } }
  state.pinWaits = { ABC: { 'ABC-7': 'busy', 'ABC-8': 'offline', 'ABC-9': 'gone', 'ABC-11': 'off' } }
}

const folderName = (path: string): string => path.split(/[\\/]/).filter((part) => part !== '').pop() ?? 'project'

/** A long token goes into the account's folder on the machine when it has one (BTN-2564), else into a folder of its own. */
function withToken(accounts: MachineAccount[], picked: MachineAccount | undefined, added: MachineAccount): MachineAccount[] {
  const held = picked ?? accounts.find((entry) => entry.agent === added.agent && entry.paysPerToken !== true && added.email !== null && entry.email === added.email)
  if (held === undefined) return [...accounts, added]
  return accounts.map((entry) => (entry === held ? { ...entry, signedIn: true, longToken: true as const } : entry))
}

const CONNECT_CHECKS = ['repo', 'remote', 'branch', 'trust', 'packages', 'push'].map((step) => `machine-${step}`)

/** What the address typed in the block "Git server" holds (BTN-2726), by a word in it. */
const addressState = (url: string): AddressState =>
  !url.includes('://') && !url.includes('@') ? 'invalid' : url.includes('taken') ? 'taken' : url.includes('denied') ? 'denied' : 'empty'

/** The step a fake connection stops at: the laptop's push check, or a send to an address with `nopush` in it. */
const connectFailing = (body: Record<string, unknown>): string | undefined =>
  body.machine === 'machine-1' || String(body.address ?? '').includes('nopush') ? 'machine-push' : undefined

/**
 * The job "Connect" starts (BTN-1271): done at once, except where `connectFailing` names a step, which fails with what to do.
 */
function connectJob(state: EvenKeelState, body: Record<string, unknown>): StepJob {
  const machine = String(body.machine)
  const cloned = body.clone === true || body.send === true || machine === OWN
  const ids = [...(body.send === true ? ['machine-send'] : []), ...(cloned ? ['machine-clone'] : []), 'machine-place', ...CONNECT_CHECKS, 'machine-enable']
  const failing = ids.indexOf(connectFailing(body) ?? '')
  const at = new Date().toISOString()
  const steps: JobStep[] = ids.map((id, index) =>
    failing === -1 || index < failing ? { id, state: 'done', startedAt: at, endedAt: at } : index === failing ? { id, state: 'failed', startedAt: at, endedAt: at } : { id, state: 'waiting' },
  )
  return {
    id: `job-machine-${Date.now()}`,
    kind: 'machine',
    subject: state.machineNames?.[machine] ?? machine,
    project: String(body.project),
    steps,
    failure: failing === -1 ? null : notice('pool.noPush', { remote: 'https://git.example.com/acme/abc.git' }),
    done: failing === -1,
    undoable: failing !== -1,
  }
}

/** The project whose push check fails in the fake's "Connect" of the window "Add a machine": the laptop's last. */
const joinFailing = (machine: string, requests: JoinRequest[]): string | undefined => (machine === 'machine-1' && requests.length > 1 ? requests.at(-1)?.project : undefined)

/**
 * The job "Connect" of the window "Add a machine" starts (BTN-1263): each project's steps done at once, except on the
 * laptop with more than one project, where the last one's push check fails with what to do.
 */
function joinJob(state: EvenKeelState, body: Record<string, unknown>): StepJob {
  const machine = String(body.machine)
  const requests = (body.projects as JoinRequest[] | undefined) ?? []
  const failing = joinFailing(machine, requests)
  const at = new Date().toISOString()
  let failed = false
  const steps: JobStep[] = requests.flatMap(({ project, clone }) =>
    [...(clone ? ['machine-clone'] : []), 'machine-place', ...CONNECT_CHECKS, 'machine-enable'].map((step): JobStep => {
      const id = `${step}@${project}`
      if (failed) return { id, state: 'waiting' }
      if (project === failing && step === 'machine-push') {
        failed = true
        return { id, state: 'failed', startedAt: at, endedAt: at }
      }
      return { id, state: 'done', startedAt: at, endedAt: at }
    }),
  )
  return {
    id: `job-join-${Date.now()}`,
    kind: JOIN_KIND,
    subject: state.machineNames?.[machine] ?? (machine === 'machine-1' ? 'Example laptop' : machine),
    steps,
    failure: failed ? notice('pool.noPush', { remote: `https://git.example.com/acme/${(state.projectKeys[failing!] ?? 'abc').toLowerCase()}.git` }) : null,
    done: !failed,
    undoable: failed,
  }
}

/**
 * `?machines=signIn|login|offline|nocli` (BTN-1245): a machine elsewhere where the active Claude account is not signed
 * in; `login` with its sign-in under way, `offline` gone from the link, `nocli` without the Claude CLI (`nocliBox` — in a
 * container, where nobody can install it: no command, BTN-1830), `token` with the
 * other machine on long tokens (BTN-1002), `tokenAlone` on long tokens of the hub's Claude folders signed out, so no
 * machine polls them (BTN-1266; with `?accounts=tokenOnly`), `tokenDiffer` on long tokens whose windows differ from
 * the hub's poll (BTN-1267), `global` with the laptop's global Claude folder signed in as the active account but not
 * added (BTN-1568), `folders` with the laptop's folders signed out — a subscription's, its launch account, a key's, one
 * that tells no way (BTN-1585) and a long token's, `spare` with the laptop on the shared `~/.claude` and a long token
 * of the same account waiting beside it, `spareLogin` with that token being issued (BTN-2695). Its commands go through
 * `fakeMachineCommand`. `copy` (`?machineCopy=downloading|failed`, BTN-2012) is the laptop's own download of the hub's
 * checked copy of Claude Code: a third of it, or failed.
 */
export function fakeMachineSignIns(state: EvenKeelState, mode: string | null, copy: string | null = null): MachineSignIn[] | undefined {
  if (mode === null) return undefined
  const alone = mode === 'tokenAlone'
  const differ = mode === 'tokenDiffer'
  const desktop: MachineSignIn = {
    machine: 'machine-2', name: 'Example desktop', online: true, login: null, missing: [], issuesToken: true,
    accounts: state.account.accounts
      .filter((entry) => (alone ? entry.longToken === undefined && entry.lastEmail != null : entry.status?.loggedIn === true))
      .map((entry) => ({
        key: entry.key, agent: entry.agent, email: entry.status?.email ?? entry.lastEmail ?? null, signedIn: true,
        ...((mode === 'token' || alone || differ) && { longToken: true as const }),
        ...(entry.loginExpiresAt !== null && { loginExpiresAt: entry.loginExpiresAt }),
        ...((entry.apiKey || entry.cloud !== undefined) && { paysPerToken: true as const }),
        ...(entry.heldKey !== undefined && { heldKey: entry.heldKey }),
        ...(entry.agent === OPENCODE && { openCode: { authMethod: entry.status?.authMethod ?? null, providers: entry.status?.subscriptionType ?? null } }),
        ...(signInBroken(entry.usage) && { usage: entry.usage }),
        ...(goKeyExpired(entry.usage) && { usage: entry.usage, keyReplaceable: true as const }),
        ...(alone && { sessionsOnly: true as const }),
        ...(differ && { limitsDiffer: true as const }),
      })),
  }
  if (mode === 'folders') {
    const tokenUntil = new Date(Date.now() + 10 * 86_400_000).toISOString()
    desktop.accounts.push(...DESKTOP_KEYS, { key: 'ci-long', agent: 'claude', email: 'ci@example.com', signedIn: true, longToken: true, tokenUntil })
  }
  const active = state.account.accounts.find((entry) => entry.key === state.account.active)
  const activeEmail = active?.status?.email ?? null
  const laptop: MachineSignIn = {
    machine: 'machine-1', name: 'Example laptop', online: mode !== 'offline', login: null, missing: mode === 'nocli' || mode === 'nocliBox' ? ['claude'] : [], issuesToken: true,
    ...(mode === 'nocli' && { installs: { claude: installCommand('claude', 'linux') } }),
    ...(mode === 'global' && activeEmail !== null && { globals: [{ key: 'global', agent: active?.agent ?? 'claude', email: activeEmail }] }),
    accounts: mode === 'folders' ? FOLDERS : mode === 'twin' ? twinFolders(active?.key ?? 'work', activeEmail) : mode === 'spare' ? spareFoldersOf(activeEmail) : mode === 'spareLogin' ? spareFoldersOf(activeEmail).slice(0, 1) : [],
    ...(mode === 'spare' || mode === 'spareLogin' ? { active: 'global' } : {}),
    ...(mode === 'folders' && { active: 'john.doe@example.com' }),
    ...(copy === 'downloading' && { copies: { claude: { checked: { status: 'downloading' as const, received: 113_000_000, total: 340_000_000 } } } }),
    ...(copy === 'failed' && { copies: { claude: { checked: { status: 'failed' as const, received: 0, total: 0 } } } }),
  }
  if (mode === 'many') return [...manyMachines(state, laptop), desktop]
  const machines = [laptop, desktop]
  if (mode === 'spareLogin') {
    const login: MachineSignIn['login'] = { ...loginOf('claude', null)!, token: { account: state.account.active }, into: null, intoShared: true }
    return machines.map((machine) => (machine === laptop ? { ...machine, login } : machine))
  }
  return mode === 'login' ? machines.map((machine) => (machine === laptop ? { ...machine, login: loginOf('claude', null) } : machine)) : machines
}

/** `spare`: the laptop's shared `~/.claude` and the long token of the same account that waits for its sign-in to end. */
const spareFoldersOf = (email: string | null): MachineSignIn['accounts'] => [
  { key: 'global', agent: 'claude', email, signedIn: true },
  { key: 'token', agent: 'claude', email, signedIn: true, longToken: true, spare: true },
]

/**
 * `twin`: the laptop has two folders of the active account — the one its sessions run in, on a long token and named
 * otherwise, and a signed-out one named as the hub's (BTN-2568).
 */
const twinFolders = (key: string, email: string | null): MachineSignIn['accounts'] => [
  { key: 'token', agent: 'claude', email, signedIn: true, longToken: true },
  { key, agent: 'claude', email, signedIn: false },
]

/** `folders`: the desktop's own key folders, which the laptop's key window offers to take (EKR-155). */
const DESKTOP_KEYS: MachineSignIn['accounts'] = [
  { key: 'build-openai', agent: 'codex', email: null, signedIn: true, paysPerToken: true, keyReplaceable: true, name: 'Build key', heldKey: fakeHeldKey('codex', 'build-openai') },
  { key: 'anthropic-ci', agent: 'claude', email: null, signedIn: true, paysPerToken: true, keyReplaceable: true, heldKey: fakeHeldKey('claude', 'anthropic-ci') },
]

const FOLDERS: MachineSignIn['accounts'] = [
  { key: 'john.doe@example.com', agent: 'claude', email: 'john.doe@example.com', signedIn: false },
  { key: 'example-api', agent: 'codex', email: null, signedIn: false, paysPerToken: true, keyReplaceable: true },
  { key: 'spare', agent: 'claude', email: null, signedIn: false },
  { key: 'ci-token', agent: 'claude', email: 'john.doe@example.com', signedIn: false, longToken: true },
]

/**
 * `many`: the laptop keeps the active account's folder signed out, the nodes run it — 5 and 6 on long tokens, 9 off
 * the link — so its row has nine machines, four labels and "+5".
 */
function manyMachines(state: EvenKeelState, laptop: MachineSignIn): MachineSignIn[] {
  const active = state.account.accounts.find((entry) => entry.key === state.account.active)
  const email = active?.status?.email ?? null
  const account = { key: active?.key ?? 'work', agent: active?.agent ?? 'claude', email }
  return [
    { ...laptop, accounts: [{ ...account, signedIn: false }] },
    ...MANY_NODES.map((node): MachineSignIn => ({
      machine: `machine-${node}`, name: `Example node ${node}`, online: node !== 9, login: null, missing: [],
      accounts: [{ ...account, signedIn: true, ...((node === 5 || node === 6) && { longToken: true as const }) }],
    })),
  ]
}

const loginOf = (agent: string, target: string | null, method?: unknown): MachineSignIn['login'] => ({
  agent, target, ...(typeof method === 'string' && { method }), startedAt: new Date().toISOString(), urls: ['https://claude.ai/oauth/authorize?code=true&client_id=example'],
  deviceCode: null, output: 'Opening browser to sign in…\nPaste code here if prompted >', error: null, codeSent: false,
})

/**
 * `?machineRequest=1|docker|many` (BTN-1620): a machine asks to join by the address — a server, in a container with
 * `docker`, two more behind it with `many`.
 */
export function fakeMachineRequests(mode: string | null): MachineRequest[] | undefined {
  if (mode === null) return undefined
  const asking = (id: string, host: string, from: string, patch: Partial<MachineAbout> = {}): MachineRequest => ({
    id, about: about(host, { agents: { claude: '2.1.322' }, ...patch }), code: 'K7Q-4M2', from, expiresAt: Date.now() + REQUEST_MS,
  })
  const first = asking('request-1', 'bench-box', '192.168.1.42', mode === 'docker' ? { container: true, root: '/home/node/.local/share/even-keel/projects' } : {})
  if (mode !== 'many') return [first]
  return [first, asking('request-2', 'example-mini', '192.168.1.43', { os: 'darwin 24.1.0' }), asking('request-3', 'example-tower', '192.168.1.44', { os: 'win32 10.0.26200', root: null })]
}

/** The machines' sign-in commands on the fake state; `null` — not one of them. */
export function fakeMachineCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name === 'machines/decline') return { ...state, machineRequests: (state.machineRequests ?? []).filter((each) => each.id !== body.request) }
  if (name === 'machines/connect') return { ...state, jobs: [...(state.jobs ?? []), connectJob(state, body)] }
  if (name === 'machines/join') return { ...state, jobs: [...(state.jobs ?? []), joinJob(state, body)] }
  const machines = state.machineSignIns
  if (machines === undefined || !name.startsWith('machines/')) return null
  const change = (machine: string, patch: (each: MachineSignIn) => MachineSignIn): EvenKeelState => ({
    ...state, machineSignIns: machines.map((each) => (each.machine === machine ? patch(each) : each)),
  })
  const machine = String(body.machine)
  if (name === 'machines/login') return change(machine, (each) => ({ ...each, login: loginOf(String(body.agent ?? 'claude'), typeof body.account === 'string' ? body.account : null, body.method) }))
  if (name === 'machines/cancel') return change(machine, (each) => ({ ...each, login: null }))
  if (name === 'machines/useGlobal') {
    return change(machine, (each) => {
      const global = each.globals?.find((entry) => entry.agent === body.agent)
      if (global === undefined) throw new Error('Unknown account')
      const { globals: all, ...rest } = each
      const globals = all!.filter((entry) => entry !== global)
      return {
        ...rest, ...(globals.length > 0 && { globals }),
        accounts: [...each.accounts, { key: global.key, agent: global.agent, email: global.email, signedIn: true }],
      }
    })
  }
  if (name === 'machines/checkClis') return state
  if (name === 'machines/copyAgain') {
    const agent = String(body.agent)
    return change(machine, (each) => ({ ...each, copies: { ...each.copies, [agent]: { checked: { status: 'downloading', received: 0, total: 0 } } } }))
  }
  if (name === 'machines/installCli') {
    const agent = String(body.agent)
    return change(machine, (each) => {
      const command = each.installs?.[agent]
      if (command === undefined) throw new Error('Unknown agent')
      return { ...each, install: { agent, command, startedAt: new Date().toISOString(), output: FAKE_INSTALL_OUTPUT, state: 'running' } }
    })
  }
  if (name === 'machines/token') {
    const hub = state.account.accounts.find((entry) => entry.key === body.account)
    const given = String(body.name ?? '').trim()
    // A token of nobody's containing "known" is of an account the machine has (BTN-2711).
    const known = body.account === undefined && body.folder === undefined && String(body.token).includes('known')
    const there = state.machineSignIns?.find((each) => each.machine === machine)?.accounts.find((entry) => entry.agent === 'claude' && entry.longToken !== true)
    if (known && there !== undefined) throw fail('account.tokenAccountHere', { account: there.email ?? there.key, folder: there.key })
    return change(machine, (each) => {
      const own = each.accounts.find((entry) => entry.key === body.folder)
      const email = hub?.status?.email ?? own?.email ?? null
      return { ...each, accounts: withToken(each.accounts, own, { key: given || 'token', agent: 'claude', email, signedIn: true, longToken: true }) }
    })
  }
  if (name === 'machines/key') {
    const folder = typeof body.folder === 'string' ? body.folder : undefined
    return change(machine, (each) => {
      const held = each.accounts.find((entry) => entry.key === folder && entry.keyReplaceable === true)
      if (held !== undefined) return { ...each, accounts: each.accounts.map((entry) => (entry === held ? { ...entry, signedIn: true } : entry)) }
      const agent = each.accounts.find((entry) => entry.key === folder)?.agent ?? String(body.agent ?? 'claude')
      const key = `${String(body.name ?? '').trim() || folder || 'api'}-key`
      return { ...each, accounts: [...each.accounts, { key, agent, email: null, signedIn: true, paysPerToken: true, keyReplaceable: true }] }
    })
  }
  if (name === 'machines/sharedKey') {
    // The hub reads the key where it is: the page only names the folder and its place.
    const place = typeof body.fromMachine === 'string' ? machines.find((each) => each.machine === body.fromMachine)?.accounts : state.account.accounts
    const from = place?.find((entry) => entry.key === body.from)
    if (from?.heldKey === undefined) throw fail('account.unknown', { key: String(body.from) })
    const given = String(body.name ?? '').trim()
    const folder = typeof body.folder === 'string' ? body.folder : undefined
    return change(machine, (each) => {
      const copy = { agent: String(body.agent), email: null, signedIn: true, paysPerToken: true as const, keyReplaceable: true as const, heldKey: from.heldKey, ...(given !== '' && { name: given }) }
      if (folder !== undefined) return { ...each, accounts: each.accounts.map((entry) => (entry.key === folder ? { ...entry, ...copy, agent: entry.agent } : entry)) }
      return { ...each, accounts: [...each.accounts, { key: `${given || String(body.from)}-key`, ...copy }] }
    })
  }
  if (name === 'machines/sharedToken') {
    const from = state.account.accounts.find((entry) => entry.key === body.from)
    const same = state.account.accounts.find((entry) => entry.key === from?.longToken?.sameAs)
    return change(machine, (each) => ({
      ...each,
      accounts: withToken(each.accounts, undefined, { key: String(body.from), agent: 'claude', email: same?.status?.email ?? null, signedIn: true, longToken: true }),
    }))
  }
  if (name === 'machines/setupToken') {
    const { machine: _, ...asked } = body as unknown as TokenAsk & { machine: string }
    const target = asked.replace === true ? (asked.folder ?? null) : null
    const email = state.account.accounts.find((entry) => entry.key === asked.account)?.status?.email
    return change(machine, (each) => {
      const into = target ?? asked.folder ?? each.accounts.find((folder) => folder.agent === 'claude' && folder.key !== 'global' && folder.email === email)?.key ?? null
      return { ...each, login: { ...loginOf('claude', target)!, output: '', into, token: asked } }
    })
  }
  if (name === 'machines/code') {
    const active = state.account.accounts.find((entry) => entry.key === state.account.active)
    const login = state.machineSignIns!.find((each) => each.machine === machine)?.login
    if (login?.token !== undefined) {
      if (String(body.code).split('#')[0]!.trim() === 'check') return change(machine, (each) => ({ ...each, login: { ...login, codeSent: true, checking: true } }))
      const issued = fakeMachineCommand(state, 'machines/token', { machine, ...login.token, token: 'sk-ant-oat01-issued-here' })!
      return { ...issued, machineSignIns: issued.machineSignIns!.map((each) => (each.machine === machine ? { ...each, login: null } : each)) }
    }
    return change(machine, (each) => ({
      ...each, login: null,
      accounts: [...each.accounts, { key: active?.status?.email ?? 'john.doe@example.com', agent: 'claude', email: active?.status?.email ?? null, signedIn: true }],
    }))
  }
  return null
}
