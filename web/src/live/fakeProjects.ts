import { fail, notice, NoticeError, type Notice } from '../../../src/notice/notice.js'
import type { BranchChoice, EvenKeelState, FeedView, ProjectCheck, ProjectDraft, ProjectForm } from '../../../src/state.js'
import { DEFAULT_RULES, type ChainRules } from '../../../src/chain/rules.js'
import type { StatusMoves } from '../../../src/chain/moves.js'
import { colorsOf, type ProjectColor } from '../../../src/projects/colors.js'
import { fakeProjectMaps } from './fakeConfig.js'
import { fakePlace, fakeTarget, withAddedJob } from './fakeCreation.js'
import { withSavedMilestoneOrder } from './fakeMilestones.js'

const ownColors = (forms: Record<string, ProjectForm>): Record<string, ProjectColor> =>
  Object.fromEntries(Object.entries(forms).flatMap(([key, form]) => (form.color === null ? [] : [[key, form.color]])))

/** The fake repository's branches: `release/v1` lives only on `origin`. */
const BRANCHES: BranchChoice[] = [
  { name: 'main', remote: null },
  { name: 'master', remote: null },
  { name: 'develop', remote: null },
  { name: 'release/v1', remote: 'origin' },
]
const KEY = /^[A-Z][A-Z0-9_]{0,4}$/
/** The `fresh` repositories given their first commit by the wizard's button (`git/init`). */
const born = new Set<string>()

/** The main machine elsewhere the wizard's field is read on: its system, the folder a name goes into, the refusal of a path in none of its folders. */
export interface FakePlaceOf {
  platform: NodeJS.Platform
  dir: string
  outside(folder: string): Notice
}

/** `?projects=none` — the config has no projects yet: the first start, before the wizard. */
export function fakeNoProjects(state: EvenKeelState): EvenKeelState {
  return {
    ...state,
    projects: [],
    ...fakeProjectMaps({}),
    config: { ...state.config, projects: {}, feeds: {}, trackerLocked: [] },
    chain: { ...state.chain, active: [], queue: [], projects: {}, skipped: {}, leftovers: {} },
    tasks: [],
    sessions: [],
    ci: {},
    remotes: {},
    sameRepository: {},
    pullReadiness: {},
    taskSessions: {},
    fixes: {},
    launches: [],
  }
}

/**
 * The wizard's check by the fake's rules: a path with `nope` is not a repository, one with `fresh` has no commits, one with `master` is on that branch,
 * a branch outside main/master/develop/release/v1 is created by adding, one with a space is no branch name; `?wizard=untrusted|off|failed` — the folder is not trusted,
 * the tracker has no variables, the tracker does not answer. On a machine elsewhere a path with `outside` is in none of its folders of projects (BTN-2126).
 */
export function fakeCheck(state: EvenKeelState, draft: ProjectDraft, mode: string | null, away?: FakePlaceOf): ProjectCheck {
  const path = draft.repo.trim()
  const none = { root: null, current: null, suggested: null, branches: null }
  if (away !== undefined && path.includes('outside')) {
    return { repo: { ...none, notice: away.outside(path) }, entry: null, yields: [], tracker: null, trusted: null, platform: away.platform, user: 'EvenKeelSvc', service: true }
  }
  // A main machine elsewhere reads the field itself (BTN-2091): its system and projects folder.
  const host = { platform: away?.platform ?? state.platform, user: 'EvenKeelSvc', service: true }
  const target = fakeTarget({ ...state, platform: host.platform }, draft)
  if (target !== null) {
    const read = target.read === null ? {} : { read: target.read }
    if (target.draft === null) return { repo: { ...none, ...read, notice: target.notice }, entry: null, yields: [], tracker: null, trusted: null, ...host }
    const resolved = fakeCheck(state, target.draft, mode, away)
    return { ...resolved, repo: { ...resolved.repo, ...read } }
  }
  const placed = fakePlace(state, draft, away?.dir)
  if (placed !== null) {
    // A folder Even Keel makes or fills is trusted when the project is created: nothing to ask yet.
    const entry = placed.root === null || placed.notice !== null ? null : entryNotice(state, draft)
    const tracker = placed.root === null || placed.notice !== null || entry !== null ? null : trackerOf(draft.tracker, mode)
    return { repo: placed, entry, yields: [], tracker, trusted: null, ...host }
  }
  if (draft.git === false) return plainCheck(state, draft, mode, host)
  if (path === '') return { repo: { ...none, notice: null }, entry: null, yields: [], tracker: null, trusted: null, ...host }
  if (path.includes('nope')) {
    const detail = 'fatal: not a git repository (or any of the parent directories): .git'
    return { repo: { ...none, notice: notice('wizard.notRepo', { path }, { detail }) }, entry: null, yields: [], tracker: null, trusted: null, ...host }
  }
  if (path.includes('foreign')) {
    const command = `git config --global --add safe.directory ${path}`
    const detail = `fatal: detected dubious ownership in repository at '${path}'\nTo add an exception for this directory, call:\n\n\t${command}`
    return { repo: { ...none, notice: notice('wizard.untrustedRepo', { path, command }, { detail }) }, entry: null, yields: [], tracker: null, trusted: null, ...host }
  }
  if (path.includes('fresh') && !born.has(path)) return { repo: { ...none, root: path.replace(/\\/g, '/'), notice: notice('wizard.noCommits', {}) }, entry: null, yields: [], tracker: null, trusted: null, ...host }
  const root = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const current = root.includes('master') ? 'master' : 'main'
  const suggested = draft.tracker === 'github' ? `octo-org/${root.split('/').pop()}` : null
  const branches = { current, head: 'a1b2c3d', branches: [...BRANCHES.filter((each) => each.name === current), ...BRANCHES.filter((each) => each.name !== current)] }
  const repo = { root, current, suggested, branches, notice: repoNotice(state, root, draft.branch.trim()) }
  const shared = sharedWith(state, draft)
  const entry = entryNotice(state, draft) ?? (shared.length > 0 && draft.milestones.length === 0 ? notice('wizard.trackerShared', { project: shared[0]! }) : null)
  const yields = entry === null && draft.milestones.length > 0 ? shared : []
  // Only a Claude project is asked about the folder's trust (BTN-310).
  const claude = (draft.provider ?? state.config.shared.provider) === 'claude'
  const trusted = claude ? mode !== 'untrusted' : null
  if (entry !== null || repo.notice !== null) return { repo, entry, yields, tracker: null, trusted, ...host }
  return { repo, entry, yields, tracker: trackerOf(draft.tracker, mode), trusted, ...host }
}

/** A draft without git: any full path passes, a relative one and a folder another project has do not; blank — Even Keel's own folder. */
function plainCheck(state: EvenKeelState, draft: ProjectDraft, mode: string | null, host: Pick<ProjectCheck, 'platform' | 'user' | 'service'>): ProjectCheck {
  const path = draft.repo.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  const none = { current: null, suggested: null, branches: null }
  const failed = (notice: ProjectCheck['repo']['notice']): ProjectCheck => ({ repo: { ...none, root: null, notice }, entry: null, yields: [], tracker: null, trusted: null, ...host })
  if (path !== '' && !/^(?:[A-Za-z]:)?\/|^~/.test(path)) return failed(notice('wizard.relativePath', { path }))
  const taken = Object.entries(state.config.projects).find(([, form]) => form.repo.toLowerCase() === path.toLowerCase())
  const root = path === '' ? 'C:/Users/EvenKeelSvc/AppData/Local/even-keel/projects' : path
  const repo = { ...none, root, notice: taken === undefined ? null : notice('wizard.folderTaken', { project: taken[0] }) }
  const entry = entryNotice(state, draft)
  const claude = (draft.provider ?? state.config.shared.provider) === 'claude'
  const trusted = claude && path !== '' ? mode !== 'untrusted' : null
  if (entry !== null || repo.notice !== null) return { repo, entry, yields: [], tracker: null, trusted, ...host }
  return { repo, entry, yields: [], tracker: trackerOf(draft.tracker, mode), trusted, ...host }
}

/** The labels of the Huly projects that read the draft's Huly project: its own value, or its key. */
function sharedWith(state: EvenKeelState, draft: ProjectDraft): string[] {
  if (draft.tracker !== 'huly') return []
  const place = draft.trackerProject.trim() || draft.key.trim()
  return state.projects
    .filter((project) => {
      const form = state.config.projects[project]
      return form?.tracker === 'huly' && (form.trackerProject ?? state.projectKeys[project]) === place
    })
    .map((project) => state.projectLabels[project] ?? project)
}

function repoNotice(state: EvenKeelState, root: string, branch: string): ProjectCheck['repo']['notice'] {
  const taken = Object.entries(state.config.projects).find(([, form]) => form.repo.toLowerCase() === root.toLowerCase())
  if (taken !== undefined) return notice('wizard.repoTaken', { project: taken[0] })
  if (/\s/.test(branch)) return notice('wizard.branchName', { value: branch })
  return null
}

function entryNotice(state: EvenKeelState, draft: ProjectDraft): ProjectCheck['entry'] {
  const key = draft.key.trim()
  if (!KEY.test(key)) return notice('wizard.keyShape', { value: key })
  // Projects may share a key (BTN-271), but not on GitHub with another repository: the task ids of both would be the same.
  if (draft.tracker !== 'github' && draft.tracker !== 'gitlab') return null
  const repo = draft.trackerProject.trim() || null
  const pattern = draft.tracker === 'gitlab' ? /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)+$/ : /^[\w.-]+\/[\w.-]+$/
  if (!pattern.test(repo ?? '')) return notice('wizard.trackerPlace', { example: draft.tracker === 'gitlab' ? 'group/subgroup/project' : 'octo-org/example' })
  const other = state.projects.find((project) => {
    const form = state.config.projects[project]
    return state.projectKeys[project] === key && form?.tracker === draft.tracker && form.trackerProject !== repo
  })
  return other === undefined ? null : notice('wizard.keyTaken', { key, project: state.projectLabels[other] ?? other })
}

function trackerOf(name: string, mode: string | null): ProjectCheck['tracker'] {
  const title = name === 'github' ? 'GitHub' : name === 'linear' ? 'Linear' : name === 'gitlab' ? 'GitLab' : name === 'jira' ? 'Jira' : name === 'forgejo' ? 'Forgejo' : 'Huly'
  if (mode === 'off') {
    const variables =
      name === 'github' ? ['GITHUB_TOKEN']
      : name === 'linear' ? ['LINEAR_API_KEY']
      : name === 'gitlab' ? ['GITLAB_TOKEN']
      : name === 'jira' ? ['JIRA_URL', 'JIRA_EMAIL', 'JIRA_TOKEN']
      : ['HULY_URL', 'HULY_EMAIL', 'HULY_PASSWORD', 'HULY_WORKSPACE']
    return { ok: false, missing: variables, open: null, openToAll: false, notice: notice('wizard.trackerOff', { tracker: title, variables }) }
  }
  if (mode === 'failed') {
    return { ok: false, missing: [], open: null, openToAll: false, notice: notice('wizard.trackerFailed', { tracker: title }, { detail: 'connect ETIMEDOUT 10.0.0.5:443' }) }
  }
  // The fake GitHub repository is public: the wizard shows its warning.
  const forge = name === 'github' || name === 'gitlab'
  // Whatever the tracker, so that the wizard's default one shows it without a pick.
  const template = name === 'gitlab' ? '.gitlab/issue_templates/Bug.md' : '.github/ISSUE_TEMPLATE/bug_report.yml'
  const templateHits = mode === 'templates' ? { templateHits: [{ label: 'bug', template }] } : {}
  return { ok: true, missing: [], open: 7, openToAll: forge && mode !== 'templates', ...templateHits, notice: null }
}

let identityLost = false

/** `?git=late` (BTN-1861): git loses its name and e-mail between the wizard's check and the first Add, once a page load. */
function losesIdentity(state: EvenKeelState): boolean {
  if (identityLost || typeof location === 'undefined' || new URLSearchParams(location.search).get('git') !== 'late') return false
  if (state.git === undefined || state.git.name === null) return false
  identityLost = true
  return true
}

/** `project/add` puts the draft in as the service would, `project/remove` refuses a project whose chain runs. */
export function fakeProjectCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name === 'git/init') {
    born.add(String(body.repo))
    return state
  }
  if (name === 'project/add') {
    if (losesIdentity(state)) {
      // The service's own read of the field refuses, and the wizard's check after it sees git without them.
      state.git = { ...state.git!, name: null, email: null }
      throw fail('git.noIdentity', {})
    }
    const typed = body as unknown as ProjectDraft
    // "Create" reads the one field as the check did (BTN-1093); a refused one would have kept "Add" closed.
    const draft = fakeTarget(state, typed)?.draft ?? typed
    const root = fakePlace(state, draft)?.root ?? null
    return withAddedJob(state, withProject(state, root === null ? draft : { ...draft, repo: root }), draft)
  }
  if (name === 'project/feed/add' || name === 'project/feed/remove' || name === 'project/feed/rules') return withFeeds(state, name, body)
  if (name === 'project/moves') return withMoves(state, body)
  if (name === 'project/milestone-order') return withSavedMilestoneOrder(state, body)
  if (name === 'project/git') return withGit(state, body)
  if (name !== 'project/remove') return null
  const id = String(body.project)
  if (!state.projects.includes(id)) throw fail('config.unknownProject', { key: id })
  if (state.chain.active.some((chain) => chain.project === id) || state.chain.queue.includes(id)) {
    throw new NoticeError(notice('project.removeBlocked', { project: id }, { items: [notice('project.removeChain', {})] }))
  }
  const { [id]: _form, ...projects } = state.config.projects
  const { [id]: _key, ...keys } = state.projectKeys
  return { ...state, projects: state.projects.filter((each) => each !== id), ...mapsOf(keys, projects), config: { ...state.config, projects } }
}

/** `?gitChanges=<n>`: the folder of a project without git holds n uncommitted changes, as a repository added so (BTN-1054). */
export function fakeGitChanges(count: string | null): { files: string[] } {
  const total = Math.max(0, Number(count) || 0)
  const files = Array.from({ length: total }, (_, index) =>
    index === 0 ? 'M README.md' : index === 1 ? '?? notes/' : index === 2 ? 'R docs/old-name.md → docs/a-much-longer-new-name-for-the-guide.md' : `M src/module-${index}.ts`,
  )
  return { files }
}

/** `project/git` turns git on between tasks and never off; a running chain refuses as the service would. */
function withGit(state: EvenKeelState, body: Record<string, unknown>): EvenKeelState {
  if (body.on !== true) throw fail('project.gitStaysOn', {})
  const id = String(body.project)
  const form = state.config.projects[id]
  if (form === undefined) throw fail('config.unknownProject', { key: id })
  const inHand = state.chain.active.find((chain) => chain.project === id)?.current?.task ?? null
  if (inHand !== null) {
    const label = state.projectKeys[id] ?? id
    throw new NoticeError(notice('project.gitBusy', { project: label }, { items: [notice('project.gitTaskInHand', { task: inHand })] }))
  }
  const branch = typeof body.branch === 'string' ? { branch: body.branch } : {}
  const next: ProjectForm = { ...form, git: true, slot: typeof body.slot === 'number' ? body.slot : 0, ...branch }
  const { [id]: _, ...found } = state.gitFound ?? {}
  return { ...state, gitFound: found, config: { ...state.config, projects: { ...state.config.projects, [id]: next } } }
}

/** `project/feed/add` refuses a key that is no project key or that a project or feed already gives; a locked feed can still go. */
function withFeeds(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState {
  const project = String(body.project)
  const feeds = state.config.feeds[project] ?? []
  const next = (list: FeedView[]): EvenKeelState => {
    const { [project]: _, ...rest } = state.config.feeds
    return { ...state, config: { ...state.config, feeds: list.length === 0 ? rest : { ...rest, [project]: list } } }
  }
  if (name === 'project/feed/remove') {
    if (!feeds.some((feed) => feed.id === body.feed)) throw fail('config.unknownFeed', {})
    return next(feeds.filter((feed) => feed.id !== body.feed))
  }
  if (name === 'project/feed/rules') {
    if (!feeds.some((feed) => feed.id === body.feed)) throw fail('config.unknownFeed', {})
    const rules = (body.rules ?? {}) as Partial<ChainRules>
    const ruled = ({ chain: _, ...feed }: FeedView): FeedView => (Object.keys(rules).length === 0 ? feed : { ...feed, chain: rules })
    return next(feeds.map((feed) => (feed.id === body.feed ? ruled(feed) : feed)))
  }
  const key = String(body.key).trim()
  if (!KEY.test(key)) throw fail('config.projectKey', { where: `${state.projectKeys[project] ?? project}.feeds[${feeds.length}].key`, value: key })
  const taken = [...Object.values(state.projectKeys), ...Object.values(state.config.feeds).flat().map((feed) => feed.key)]
  if (taken.includes(key)) throw fail('config.feedPrefix', { project: state.projectLabels[project] ?? project, prefix: key, other: key })
  const place = typeof body.place === 'string' && body.place.trim() !== '' ? body.place.trim() : undefined
  return next([...feeds, { id: crypto.randomUUID(), tracker: String(body.tracker), key, ...(place === undefined ? {} : { place }) }])
}

/** `project/moves` sets the status moves of the project's main tracker (`feed: null`) or of one of its feeds; none set drops the key. */
function withMoves(state: EvenKeelState, body: Record<string, unknown>): EvenKeelState {
  const project = String(body.project)
  const moves = (body.moves ?? {}) as StatusMoves
  const set = <T extends { moves?: StatusMoves }>({ moves: _, ...rest }: T): T => (Object.keys(moves).length === 0 ? (rest as T) : { ...rest, moves } as T)
  if (body.feed === null) {
    const form = state.config.projects[project]
    if (form === undefined) throw fail('config.unknownProject', { key: project })
    return { ...state, config: { ...state.config, projects: { ...state.config.projects, [project]: set(form) } } }
  }
  const feeds = state.config.feeds[project] ?? []
  if (!feeds.some((feed) => feed.id === body.feed)) throw fail('config.unknownFeed', {})
  return { ...state, config: { ...state.config, feeds: { ...state.config.feeds, [project]: feeds.map((feed) => (feed.id === body.feed ? set(feed) : feed)) } } }
}

const mapsOf = (keys: Record<string, string>, forms: Record<string, ProjectForm>) =>
  fakeProjectMaps(keys, Object.fromEntries(Object.entries(forms).map(([project, form]) => [project, form.name ?? form.branch])))

function withProject(state: EvenKeelState, draft: ProjectDraft): EvenKeelState {
  const key = draft.key.trim()
  // A fake project's id is its key, but for one whose key another project has.
  const id = state.projects.includes(key) ? crypto.randomUUID() : key
  const form: ProjectForm = {
    testProject: false,
    name: draft.name.trim() || null,
    repo: draft.repo.trim().replace(/\\/g, '/') || `C:/Users/EvenKeelSvc/AppData/Local/even-keel/projects/${key.toLowerCase()}-3f9a1c2e`,
    branch: draft.branch.trim() || 'main',
    tracker: draft.tracker,
    trackerProject: draft.trackerProject.trim() || null,
    slot: draft.slot,
    color: colorsOf([...state.projects, id], ownColors(state.config.projects))[id] ?? null,
    brief: state.config.shared.brief,
    chain: { ...DEFAULT_RULES, requiredMilestones: draft.milestones },
    ownRules: draft.milestones.length > 0 ? ['requiredMilestones'] : [],
    prompt: null,
    beforeStart: [],
    check: [],
    afterGreen: [],
    ci: state.config.shared.ci,
    remoteProfiles: {},
    pullRequests: false,
    git: draft.git !== false,
    intakeLabel: null,
    mergeInto: null,
    carryAgent: false,
    fillMilestone: state.config.shared.fillMilestone,
    landingHold: state.config.shared.landingHold,
    quietMinutes: state.config.shared.quietMinutes,
    wakeMinutes: state.config.shared.wakeMinutes,
    changelog: 'CHANGELOG.md',
    standards: [],
    provider: null,
    profile: null,
    accounts: {},
    promptLanguage: state.config.shared.promptLanguage,
    cacheTtl: state.config.shared.cacheTtl,
    contextHandoffs: state.config.shared.contextHandoffs,
    checkpointTokens: state.config.shared.stats.checkpointTokens,
    checkpointShares: state.config.shared.stats.checkpointShares,
    own: {},
  }
  const projects = { ...state.config.projects, [id]: form }
  return {
    ...state,
    projects: [...state.projects, id],
    ...mapsOf({ ...state.projectKeys, [id]: key }, projects),
    config: { ...state.config, projects },
    chain: { ...state.chain, projects: { ...state.chain.projects, [id]: { order: [], waiting: [], backlog: [], error: null } } },
  }
}
