/** What the page reads of the machines elsewhere: types only, the page takes them through `src/state.ts`. */

import type { AccountLogin } from '../account/model.js'
import type { Notice } from '../notice/notice.js'

/**
 * What a folder on a machine is to a project before the machine is connected (BTN-1297): `free` — absent or empty, a
 * clone goes there; `clone` — a repository with one of the project's remotes, taken as it is, with a `notice` when the
 * hub had no remotes to compare (BTN-1554) or when it lacks some of the hub's, `missing` (BTN-1806); `taken` — anything
 * else, with what to do about it.
 */
export type FolderProbe = { state: 'free' } | { state: 'clone'; notice?: Notice; missing?: Array<{ name: string; url: string }> } | { state: 'taken'; notice: Notice }

/** An address typed for a project that has none (`machines/address`): `empty` — the project can be sent there. */
export type AddressState = 'empty' | 'taken' | 'denied' | 'invalid'

/**
 * What the git server holds of a project, read where its folder is (`machines/source`, BTN-2726); `from` — that machine,
 * `branch` — the main branch. `none` — no machine has the project's folder.
 */
export type GitSource =
  | { state: 'none' }
  | ({ from: string; branch: string } & (
      | { state: 'ready' | 'notPushed'; address: string }
      | { state: 'noRemote' }
      /** The machine with the folder cannot be asked: `notice` says why. */
      | { state: 'unreachable'; notice: Notice }
    ))

/** What a machine tells about itself when it joins and at every handshake: for the hub's page (BTN-1056, BTN-993). */
export interface MachineAbout {
  host: string
  /** `process.platform` and the system's release, such as `linux 6.8.0`. */
  os: string
  evenKeel: string
  node: string
  /** `null` — git does not start there. */
  git: string | null
  /** The agent CLIs asked on the machine, by the agent's name, with the version each printed (`null` — not on its PATH or silent). */
  agents: Record<string, string | null>
  /** The version of the machine's own OpenCode while it is 1.x (BTN-2730): `agents` may name Even Keel's copy instead. */
  openCode1?: string
  /** Whether git there has `user.name` and `user.email`: without them a session's commit fails. */
  gitUser: boolean
  /** Git's `user.name` there (BTN-1307); none — not set, or a machine older than the field. */
  gitName?: string
  /** Git's `user.email` there (BTN-1307); none — not set, or a machine older than the field. */
  gitEmail?: string
  /** The main folder of projects of the machine (`docs/machines/link.md`, "What a command may touch"); `null` — none. */
  root: string | null
  /** Every folder of projects there, the main one among them (BTN-2126); none — a machine older than the list. */
  roots?: MachineRoot[]
  /** How Even Keel is run in a terminal there (BTN-2126): `even-keel`, a path to its file or a Docker command. */
  cli?: string
  /** The commit of the checkout Even Keel runs from there (BTN-1275); none — a package of npm or an older machine. */
  commit?: string
  /** What is built there is not of `commit`: an update was cut off (BTN-2439). The machine finishes it itself after its start. */
  unfinished?: true
  /** Why the machine did not move itself to the hub's version (BTN-1275); none — it had no need or is moving. */
  follow?: MachineFollow
  /** Even Keel runs there in a container (BTN-1440): Docker updates it, the page gives the Compose commands. */
  container?: true
  /**
   * The link's API version of its last handshake, written by the hub (BTN-1609): another than the hub's is refused, so
   * such a machine takes no work. None — a report kept before the field.
   */
  api?: number
}

/** A folder of projects of a machine (BTN-2126); `missing` — it is not on the machine's disk now, such as of a disk unplugged. */
export interface MachineRoot {
  folder: string
  missing?: true
  /**
   * Where `folder` leads when a link is in it (BTN-2684): git on the machine names a repository by that, and the hub
   * cannot resolve another machine's links. None — no link, or a machine older than the field.
   */
  real?: string
}

/**
 * The machine did not move itself to the hub's build and stays on its own (BTN-1275, BTN-1609): `failed` — its update
 * to `to` failed and was rolled back, it tries again only at another commit or version of the hub, or at "Update";
 * `dirty` — its checkout has changes in tracked files; `manual` — it cannot update itself (no service manager, no
 * checkout nor a global package, or the hub named nothing to move to). `to` is the hub's commit for a checkout, its
 * version for a package.
 */
export interface MachineFollow {
  to: string
  stuck: 'failed' | 'dirty' | 'manual'
}

/** What the hub runs (BTN-1609): its version of Even Keel and, from a git checkout, its commit. */
export interface HubBuild {
  evenKeel?: string
  commit?: string
}

/** A name the page offers for "Hub address for machines": one of the page's names, a network card's address, the service's own. */
export interface AddressChoice {
  address: string
  from: 'allowedHosts' | 'adapter' | 'service'
  /** The network card's name, for `adapter`. */
  adapter?: string
}

/** The answer of `machines/invite`: the string, the machine it was issued for, until when it holds and the install command. */
export interface MachineInvite {
  line: string
  machine: string
  expiresAt: number
  command: string
  /** The same machine in a container (BTN-1440): the line of the Compose folder's `.env` and the join, before `up -d`. */
  docker: DockerJoin
  /** The same two with the hub's address instead of the string (BTN-1620): the machine asks, the page lets it in. */
  byAddress: { command: string; docker: DockerJoin }
}

/** A machine waiting to be let in (BTN-1620), in every tab of the page until a person decides or it expires. */
export interface MachineRequest {
  id: string
  about: MachineAbout
  /** What the machine's terminal shows too, when no one is in the middle. */
  code: string
  /** The address the request came from, as the hub saw it. */
  from: string
  expiresAt: number
}

export interface DockerJoin {
  /** `EVEN_KEEL_IMAGE_TAG=<hub's version>`: the machine runs the hub's image. */
  env: string
  join: string
}

/** A machine of the network as the page sees it (BTN-1242; its window is BTN-1056). */
export interface MachineView {
  id: string
  name: string
  createdAt: number
  revokedAt: number | null
  /** Until when its connection string can be joined with, while it has not joined. */
  inviteExpires: number | null
  joinedAt: number | null
  host: string | null
  about: MachineAbout | null
  online: boolean
  /** The projects whose pool has it. */
  projects: string[]
  /** The projects whose folder there another machine's mark holds, by that machine: the page offers to take it over. */
  taken: TakenFolder[]
}

/** A machine's snapshot over the link's limit (BTN-1560): its size, and since when the hub hears of it. */
export interface StateTooLarge {
  bytes: number
  since: number
}

/**
 * A machine as the header's machines panel shows it (BTN-1051): the own one and every joined one not revoked. What it
 * runs and what it takes next the page reads from the chain; this is what only the hub knows.
 */
export interface MachineCard {
  id: string
  name: string
  color: string
  own: boolean
  online: boolean
  /** Since when it is off the link, as this hub saw it go; `null` — online, or not seen since the hub started. */
  offlineSince: number | null
  /** Its git has a user name and e-mail: without them a session's commit fails, so it takes no task. `null` — not told yet. */
  gitUser: boolean | null
  /** Git's `user.name` and `user.email` there (BTN-1503); none — unset, not told yet or a machine older than the fields. */
  gitName?: string
  gitEmail?: string
  /**
   * Even Keel's version its report names, where its link speaks another API than the hub's (BTN-1609): the handshake
   * refuses it, so it takes no task until it moves to the hub's build. Another version on the hub's API is none.
   */
  otherBuild?: string
  /** Its snapshot is over the link's limit and none has reached the hub since (BTN-1560): it takes no task. */
  stateTooLarge?: StateTooLarge
  /**
   * Since when a proxy on the way holds its stream back, as its handshake said (BTN-1844): nothing the hub sends reaches
   * it, so it is offline for the hub's work and takes no task till the stream flows.
   */
  streamHeld?: number
  /** The agents it has a signed-in account of. */
  agents: string[]
  /** By agent, when the first of its accounts frees, where every signed-in account of that agent there is at a limit. */
  limitedUntil: Record<string, string>
  /**
   * The projects of its pool: whether it takes their tasks and whether their packages hold them there, and why (BTN-1300):
   * the enabled packages only the user makes ready there (`Packages.unready`) and the tracker's MCP server no package
   * brings (`trackerMissing`). Both empty on a held project — what passes by itself: installing, starting, the gateway.
   */
  projects: Array<{ project: string; enabled: boolean; packagesBlocked: boolean; packagesUnready: string[]; trackerMissing: string | null }>
  /** Its accounts panel with the limits it read, for the header and the accounts page of its view (BTN-1279); empty before its first snapshot. */
  accounts: MachineCardAccount[]
  /** The account folder its panel names as the launch choice; `null` — none, or not told yet. */
  active: string | null
  /** The apps on its accounts there (VS Code), for its view's row menu (BTN-1584); none — not told yet. */
  apps?: import('../account/apps.js').AppAccount[]
  /**
   * Its pool entries naming its folders, as its panel has them: what keeps a folder there from removal, so its view's
   * row menu refuses the removal the machine would (`removeProblem`, EKR-168); none — not told yet.
   */
  pool?: import('../account/model.js').PoolEntry[]
}

/** An account of a machine's card: no token and no credentials. */
export interface MachineCardAccount extends MachineAccount {
  /** The name the person gave it on that machine. */
  name: string | null
  limits: import('../limits/model.js').RateLimits | null
  /** The sessions its panel counts in the folder there, for the accounts page of its view (BTN-1570); none — none told. */
  sessions?: string[]
  /** How its new Claude sessions run there; absent for an agent with one way only. */
  transport?: import('../account/model.js').AccountEntry['transport']
  /** "Remove" was pressed in its view: the machine removes the folder once its sessions there end (BTN-1584). */
  removing?: true
  /** It pays from a key there: its removal asks "Remove the folder with the key?" (BTN-1584). */
  apiKey?: true
  /** The cloud a Claude folder there runs on (`AccountEntry.cloud`), its group in the view (BTN-2721). */
  cloud?: import('../account/model.js').AccountEntry['cloud']
  /** What the machine last read of an OpenRouter key there (`AccountEntry.keyLimit`, `balance`, BTN-2721). */
  keyLimit?: import('../account/model.js').AccountEntry['keyLimit']
  balance?: import('../account/model.js').AccountEntry['balance']
  /** The projects whose sessions run on it there by their pool entry (`AccountEntry.projects`, EKR-168); none — none. */
  projects?: string[]
}

/** A machine of a project's pool, as the section "Machines" of its settings shows it (BTN-1271). */
export interface PoolMachine {
  id: string
  name: string
  /** The hub's own machine: its folder is the project's repository and it needs no connecting. */
  own: boolean
  online: boolean
  /** The project's folder there. */
  folder: string
  /** The machine takes the project's tasks (`project_machines.enabled`). */
  enabled: boolean
  /** Its own values in the project (`project_machines.settings`, BTN-994); the own machine has none. */
  settings: MachineProjectSettings
  /** The commands after a green main it runs in its clone: its own, else the project's; `[]` — none (BTN-994). */
  afterGreen: string[]
}

/**
 * A machine's own values in a project (BTN-994, `docs/settings/levels.md`, "A machine in a project"): a command list left
 * empty or out is the project's.
 */
export interface MachineProjectSettings {
  beforeStart?: string[]
  check?: string[]
  afterGreen?: string[]
  /** The machine runs no commands after a green main, neither its own nor the project's (BTN-1597); never with `afterGreen`. */
  afterGreenOff?: true
  /** By package, then server: the stdio command that runs there instead of the catalog's. */
  servers?: Record<string, Record<string, ServerOverride>>
}

/** A stdio server's command on one machine; a field left out is the catalog's. */
export interface ServerOverride {
  command?: string
  args?: string[]
}

/** A stdio server of the project's packages on the hub, with the command the catalog runs (BTN-994). */
export interface PoolServer {
  package: string
  server: string
  command: string
  args: string[]
}

/** The section "Machines" of a project: its pool, and the machines elsewhere that may still be connected to it. */
export interface ProjectPool {
  machines: PoolMachine[]
  /**
   * Joined machines elsewhere not in the pool, with the folder a connection names by default, the machine's main folder
   * of projects (`null` for the own machine and one that did not report it) and every one of them (BTN-2126).
   */
  others: Array<{ id: string; name: string; own: boolean; online: boolean; folder: string | null; root: string | null; roots?: MachineRoot[] }>
  /** The stdio servers of the project's packages a machine elsewhere may run with a command of its own. */
  servers: PoolServer[]
  /** The project's own command lists: what a machine with none of its own runs. */
  commands?: { beforeStart: string[]; check: string[]; afterGreen: string[] }
  /** Where the project lives when the hub has no folder of it (BTN-2466); absent — the hub has one. */
  home?: ProjectHome
}

/** The machine elsewhere with the folder of a project the hub has none of, and that folder (BTN-2466). */
export interface ProjectHome {
  id: string
  name: string
  folder: string
}

/**
 * A machine elsewhere's accounts and its sign-in under way, from its mirror (BTN-1245, `docs/machines.md`, "Signing in on
 * a machine"): no token and no credentials, only what its accounts panel shows.
 */
export interface MachineSignIn {
  machine: string
  name: string
  online: boolean
  accounts: MachineAccount[]
  /** Its folder the chain's tasks there start on (its panel's `active`, BTN-1311); none — not told. */
  active?: string
  login: MachineLogin | null
  /** The agents whose CLI the machine does not find: no sign-in of theirs is offered there. */
  missing: string[]
  /** It can issue a Claude long token itself (BTN-2562); absent — a token is only pasted there. */
  issuesToken?: true
  /** Its CLI folders signed in but not added (BTN-1568): "Use it" adds one for the hub's account of the same e-mail. */
  globals?: import('../account/model.js').GlobalSignIn[]
  /** By agent, the official installer's command the machine runs for its "Install" (BTN-1502); none — none there. */
  installs?: Record<string, string>
  /** The install started there, under way or the last one ended. */
  install?: import('../agent/cli-installer.js').CliInstallView | null
  /** By agent, its own downloads of Even Keel's copies under way or failed (BTN-2012); none — none, or an older machine. */
  copies?: Record<string, import('../agent/cli-state.js').CliCopyDownloads>
}

export interface MachineAccount {
  key: string
  agent: string
  /** The e-mail its folder is signed in as, else that of the hub's account its long token is of, else the last one. */
  email: string | null
  signedIn: boolean
  /** A signed-out shared folder still held there: the folder that runs its account instead (BTN-2587). */
  worksIn?: string
  /** A long-token folder that waits for the shared `~/.claude` sign-in there to end (BTN-2695). */
  spare?: true
  /** Signed in with a long token (BTN-1002): no Remote Control there. */
  longToken?: true
  /** The token just kept there was checked while its account's limit was spent (`AccountEntry.tokenSpent`). */
  tokenSpent?: import('../account/model.js').TokenSpent
  /** When its sign-in ends there, the late end (`AccountEntry.loginExpiresAt`); absent — no end known. */
  loginExpiresAt?: string
  /** A long token's last day; absent — no token there, or one set up by hand. */
  tokenUntil?: string
  /** It runs on a key or a cloud there (BTN-1585): signed out, it gets no browser sign-in. */
  paysPerToken?: true
  /** The folder keeps an API key of its own there: a key from the hub replaces it in place (BTN-1684). */
  keyReplaceable?: true
  /** The way of `SIGN_INS` it signed in by there (BTN-2601); absent — one way, or the folder tells none. */
  signInMethod?: string
  /** Its limits' health, only of a broken sign-in (`signInBroken`) or an expired Go key (`goKeyExpired`): such a folder reads signed in. */
  usage?: import('../limits/usage.js').UsageHealth
  /** That key's kind, tail and print (EKR-155): never the key itself. */
  heldKey?: import('../account/model.js').HeldKey
  /** The name the person gave it on that machine; absent or null — none. */
  name?: string | null
  /**
   * How an OpenCode folder there is signed in, its own status's fields (`src/opencode/home.ts`): the providers of its
   * `auth.json` and whether it holds a Zen key. Its view groups it by them, not by the hub's folder of the e-mail (BTN-1982).
   */
  openCode?: { authMethod: string | null; providers: string | null }
  /** A long token whose account no machine polls: its limits come only from its sessions (BTN-1266). */
  sessionsOnly?: true
  /** A long token whose sessions tell other limit windows than the poll of its account's full sign-in (BTN-1267). */
  limitsDiffer?: true
  /**
   * The hub's folders whose account the machine's chain runs in this folder (`MachineFacts.accountsHere`, EKR-159), in
   * the hub's order; none — none, or a machine before it, matched by e-mail instead.
   */
  hubKeys?: string[]
  /** The hub's folder the user linked this folder to by hand (EKR-170, `AccountLinks`); absent — none. */
  linked?: string
  /**
   * The hub's folder whose link this folder outgrew (EKR-202, `AccountLinks.outgrownOf`): signed in to another account
   * since, its link is dropped; the row says so till it is linked or unlinked again. Absent — none.
   */
  outgrown?: string
}

/** The machine's sign-in under way as its panel shows it (`AccountLogin`); the code the person types goes back through the hub. */
export type MachineLogin = Pick<AccountLogin, 'agent' | 'method' | 'as' | 'target' | 'startedAt' | 'urls' | 'deviceCode' | 'output' | 'error' | 'codeSent' | 'token' | 'into' | 'intoShared' | 'checking'>

/** The page of one machine, the own one or one elsewhere (BTN-1272, `docs/machines/page.md`, "The machine's page"). */
export interface MachinePage {
  id: string
  name: string
  /** The hub's own machine: always on the link, its capacity is `parallel`, it cannot be revoked. */
  own: boolean
  online: boolean
  joinedAt: number | null
  /** Its report; the own machine's is read when its page is first opened. `null` — it has not told one yet. */
  about: MachineAbout | null
  /** The hub's version of Even Keel: a machine elsewhere whose report names another goes on with its tasks and takes no new ones (BTN-994). */
  hubVersion: string
  /** Its colour, its own or the palette's (`picked` says which), and the palette the page offers. */
  color: string
  picked: boolean
  palette: string[]
  /** The palette's colour by its place among the hub's machines: what "The palette's colour" gives back, shown before the answer (BTN-1515). */
  paletteColor: string
  /** How many of the hub's tasks it runs at once. */
  capacity: number
  projects: MachineProject[]
  /** The agents whose CLI the machine does not find. */
  missing: string[]
  /** Its sessions not finished. */
  sessions: Array<Pick<import('../state.js').SessionView, 'task' | 'sessionId' | 'agent' | 'model' | 'lamp' | 'cwd'>>
  taken: TakenFolder[]
  /** Its snapshot is over the link's limit (BTN-1560): the hub sees none of its sessions; none — not so, or the own machine. */
  stateTooLarge?: StateTooLarge
  /** Since when a proxy holds its stream back (BTN-1844), as `MachineCard.streamHeld`; none — not so, or the own machine. */
  streamHeld?: number
  /** Its build where it is not the hub's (BTN-1609); none — the same build, the own machine or no report yet. */
  build?: MachineBuildView
  /** A machine elsewhere's folders bound to projects' memory beyond its pool (BTN-1648); none on the own machine. */
  memory?: MemoryFolderView[]
  /** "Own configuration" (BTN-1745): its `settings.json` and `CLAUDE.md` stay out of the sync; none — no such switch. */
  ownConfig?: boolean
  /** A machine elsewhere's folders of projects (BTN-2126); none on the own machine and before the first report. */
  roots?: MachineRootView[]
}

/** A folder of projects as the machine's page shows it: the hub compares the paths, the page cannot. */
export interface MachineRootView extends MachineRoot {
  /** New projects are cloned here by default. */
  main?: true
  /** The ids of the machine's projects that lie in it, turned off too. */
  projects: string[]
  /** Those of them in no other folder of the list: while there is one, the folder cannot be removed. */
  holds: string[]
}

/** A folder on a machine bound to a project's memory (BTN-1648): the project's id and the folder's path there. */
export interface MemoryFolderView {
  project: string
  folder: string
}

/**
 * A machine elsewhere on another build than the hub's (BTN-1609): `protocol` — another API of the link, which the
 * handshake refuses, so it takes no work and moves itself; `build` — another commit or version on the hub's API: it
 * works, its page marks it quietly.
 */
export interface MachineBuildView {
  gap: 'protocol' | 'build'
  hub: HubBuild
  hubApi: number
  /** "Update" goes over the link: the machine is online on the hub's API and moves to the hub's build by itself. */
  update: boolean
  /** The hub's commit or version the machine took and moves to, as far as the hub knows. */
  moving?: string
}

/** A project of a machine's pool as its page shows it: the folder there, whether it takes the tasks, its packages. */
export interface MachineProject {
  project: string
  folder: string
  enabled: boolean
  /** The project's packages are not ready there: the chain takes none of its tasks on the machine. */
  packagesBlocked: boolean
  packagesPause: import('../notice/notice.js').Notice | null
}

/** A project's folder held by another machine (`docs/machines/machine-side.md`, "The folder's mark"). */
export interface TakenFolder {
  project: string
  /** The machine the mark names, and its name: the hub's when it knows the machine, else the mark's. */
  machine: string
  name: string
}
