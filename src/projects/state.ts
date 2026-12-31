import type { Notice } from '../notice/notice.js'
import type { RepoBranches } from './branch.js'
import type { RemoteBranchList } from './remote-branches.js'

/** A project the wizard of `/projects/add` is about to add; blank text — not given. */
export interface ProjectDraft {
  repo: string
  /** Blank — not chosen yet: the check suggests the checkout's current branch. */
  branch: string
  key: string
  name: string
  tracker: string
  trackerProject: string
  /** The tracker's profile the project runs on (`ProfileView.id`); `null` — the tracker's default profile. */
  profile: string | null
  /** Slots of the pool; `0` — a worktree per task. */
  slot: number
  /**
   * The only milestones the project takes (`chain.requiredMilestones`): a second project on one tracker project splits
   * it by them, and the projects already on it give them up (BTN-306).
   */
  milestones: string[]
  /** The agent the project's sessions run on (BTN-310); `null` — the shared provider. */
  provider: string | null
  /**
   * `false` — a project without git (BTN-883): `repo` may be blank (Even Keel makes a folder in its data folder) or
   * name a folder that is no repository or does not exist yet; `branch` and `slot` are not read.
   */
  git?: boolean
  /**
   * Where the repository comes from (BTN-1048): `clone` — cloned from `remote` when the project is created; `new` — a
   * folder made a repository with what it holds in the first commit; absent or `existing` — `repo` is a checkout
   * already there. Not read without git.
   */
  source?: RepoSource
  /** The address a `clone` is made from. */
  remote?: string
  /**
   * The name of the folder in Even Keel's projects folder, read while `repo` is blank: of a clone, of a new repository
   * and of a project without git. Blank — the suggested one (a clone: by the address; without git: by the key).
   */
  folder?: string
  /**
   * The wizard's one field "Folder or repository address" (BTN-1093), read by the service into `source`, `remote`,
   * `repo` and `folder` (`readTarget`); set, `source` is not read. A clone's own folder still comes in `folder` or `repo`.
   */
  target?: string
  /**
   * The machines elsewhere the project runs on (BTN-1271, BTN-1297): after the project is made here, each is connected
   * in turn — a clone into a free folder there, or the clone already in it. Absent or empty — the hub's own machine only.
   */
  machines?: DraftMachine[]
  /** `false` — the hub's own machine does not run the project: it is turned off in the pool once a machine elsewhere is on. */
  here?: boolean
  /**
   * The project's main machine (BTN-2091), the id of a machine elsewhere: the wizard's field is read and its folder made
   * there, not on the hub. Absent, or the own machine — the hub. With a remote the hub gets a clone of its own, turned
   * off unless `here`; without one the hub has no folder of the project at all (`docs/machines/landings.md`).
   */
  main?: string
  /** The folder of projects of the machine `main` a clone or a new folder goes into (BTN-2126); none — its main one. */
  mainRoot?: string
  /** The project is sent from its main machine to a git server, which the other machines clone it from (BTN-2728). */
  send?: boolean
  /** With `send`, the address of an empty repository for a project without a remote; absent — the remote it has. */
  address?: string
}

/** A machine elsewhere of the wizard's project, with its folder there; none — the hub's folder name in the machine's folder of projects. */
export interface DraftMachine {
  machine: string
  folder?: string
}

export type RepoSource = 'clone' | 'new' | 'existing'

/**
 * How the service read the wizard's one field (BTN-1093): `clone` — an address; `existing` — a repository's top, with
 * its first remote (`origin` first); `here` — a folder without git made a repository; `make` — a path that is not there,
 * made with a new repository; `name` — a new folder in Even Keel's projects folder.
 */
export type SourceRead =
  | { as: 'clone'; host: string }
  | { as: 'existing'; remote: { name: string; url: string } | null }
  | { as: 'here' }
  | { as: 'make' }
  | { as: 'name' }

/** The folder a clone, a new repository or a project without git would get, as the check found it (BTN-1048). */
export interface FolderPlace {
  /** Even Keel's projects folder; `null` — the folder is typed as a full path. */
  dir: string | null
  /** The folder's name in `dir`: the draft's, or the one suggested while it names none. */
  name: string
  /** `free` — not there, made on creation; `empty` — there and empty; `filled` — holds files. */
  state: 'free' | 'empty' | 'filled'
  /** A `filled` folder: what it holds; `capped` — the count stopped at its ceiling. */
  holds?: { files: number; bytes: number; capped: boolean }
  /** A clone of the same remote on the same branch already in the projects folder, which no project has. */
  existing?: string
}

/** What the wizard's check found for a draft; a step that could not be checked yet is `null`. */
export interface ProjectCheck {
  repo: {
    /** Set for a clone, a new repository and a project without git: the folder that is not the project's yet. */
    place?: FolderPlace
    /** The top of the repository the folder is in, as the entry will name it; `null` — not a git repository. */
    root: string | null
    /** The branch the checkout is on, the suggestion for the main branch; `null` — detached or not a repository. */
    current: string | null
    /** The draft tracker's project its remotes suggest (GitHub: `owner/name` of a github.com remote); `null` — none. */
    suggested: string | null
    /** What the branch field offers and what adding does to the checkout (BTN-754); `null` — not read: no repository, or one another project has. */
    branches: RepoBranches | null
    /** A clone's remote, read: what its branch field offers and whether the typed branch is there (BTN-1096). */
    remoteBranches?: RemoteBranchList
    /** How the draft's `target` was read; absent — the draft has none, or it is blank or read as nothing. */
    read?: SourceRead
    notice: Notice | null
  }
  /** What `parseConfig` says of the config with the draft added; `null` — it parses. */
  entry: Notice | null
  /** The projects (`projectLabel`) on the draft's tracker project whose chains give up the draft's milestones once it is added. */
  yields: string[]
  /** Asked once the entry parses. */
  tracker: {
    ok: boolean
    /** The tracker's variables, when none of them is set. */
    missing: string[]
    /** Open tasks of the project in the tracker. */
    open: number | null
    /** Anyone can open a task in the tracker's project (a public GitHub repository) and no label is needed to enter the chain. */
    openToAll: boolean
    /** The required labels an issue template of the folder's branch puts on for any author (BTN-1130); none — no such label. */
    templateHits?: import('../tracker/templates.js').TemplateHit[]
    notice: Notice | null
  } | null
  /**
   * Whether Claude Code trusts the folder; `null` — no repository to ask about. Asked on any agent: a task's
   * run can give the task to Claude.
   */
  trusted: boolean | null
  /** The platform of the service's machine (`process.platform`), which the folder is on: the trust command depends on it. */
  platform: string
  /** The user the service runs as: the trust is given in a terminal of theirs, or it lands in another profile (BTN-310). */
  user: string
  /**
   * Even Keel runs as a system service, whose user may not be the one at the terminal: the page then adds the command
   * from another user's terminal (BTN-687). `npm start` and the tray run as that user.
   */
  service: boolean
}

/** Claude Code's trust in a project's checkout, for its settings (`project/trust`, BTN-429). */
export interface ProjectTrust {
  folder: string
  trusted: boolean
  platform: string
  user: string
  /** As `ProjectCheck.service`. */
  service: boolean
}
