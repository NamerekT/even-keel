import { commentsAfterId } from '../tracker/comments.js'
import { trackedFetch } from '../tracker/diagnostics.js'
import { errorText } from '../tracker/error-text.js'
import { meaningsOf, resolveLabels, undescribed, type DescribedLabel, type NamedLabel } from '../tracker/labels.js'
import { fileGone, type ImportGone } from '../tracker/import.js'
import { limitOfResponse, TrackerRateLimited, untilOf } from '../tracker/rate-limit.js'
import { subtaskRef } from '../tracker/card.js'
import { numberIn, parseTaskId, type TaskStatus, type TextEdit, type TrackerTask } from '../tracker/model.js'
import { TrackerNotFound, type TaskFile, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { GITHUB_STATUSES, githubStatus, RepoMap, toCard, toTrackerTask, type GithubAuthored, type GithubCardIssue, type GithubIssue, type IssueState, type Repo } from './model.js'
import { githubEditor } from './editor.js'
import { githubImport } from './import.js'
import { EDITS, textEditOf, type GithubEdits } from './edits.js'
import { Skipped, trustedAuthor } from './trust.js'
import { GithubHttpError } from './transient.js'
import { nextPage, signedLink, uploadId, UPLOADS, uploadsIn } from './uploads.js'

export interface GithubSettings {
  token: string
  /** The place of each project by its id: its key and its repository, `owner/name`. */
  projects: Readonly<Record<string, TrackerPlace>>
}

interface GraphqlError {
  type?: string
  message: string
}

interface Connection<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: T[]
}

const API = 'https://api.github.com/graphql'
const PAGE = 100
const EDITS_BATCH = 25

const AUTHOR = 'author { login } authorAssociation'

// The author marks an outsider's issue, which enters the chain only with an entry label (BTN-1123).
const ISSUE = `id number title state stateReason closedAt updatedAt ${AUTHOR}
  repository { nameWithOwner }
  parent { number repository { nameWithOwner } }
  subIssuesSummary { total }
  blockedBy(first: 50) { nodes { number repository { nameWithOwner } } }
  labels(first: 50) { nodes { name } }
  milestone { number title dueOn }`

interface Authored {
  author: { login: string } | null
  authorAssociation: string
}

const REPOSITORY_ISSUES = `query($owner: String!, $name: String!, $states: [IssueState!], $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: $states, first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} } }
  }
}`

// GitHub orders issues by no closing time: the last changed first stands nearest (BTN-1445).
const CLOSED_ISSUES = `query($owner: String!, $name: String!, $states: [IssueState!], $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount pageInfo { hasNextPage endCursor } nodes { ${ISSUE} }
    }
  }
}`

// The same, with how many of them carry any of `labels`: the total leaves those out (BTN-2000).
const CLOSED_ISSUES_UNCOUNTED = `query($owner: String!, $name: String!, $states: [IssueState!], $first: Int!, $after: String, $labels: [String!]) {
  repository(owner: $owner, name: $name) {
    issues(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount pageInfo { hasNextPage endCursor } nodes { ${ISSUE} }
    }
    uncounted: issues(states: $states, labels: $labels) { totalCount }
  }
}`

const MILESTONE_ISSUES = `query($owner: String!, $name: String!, $number: Int!, $states: [IssueState!], $after: String) {
  repository(owner: $owner, name: $name) {
    milestone(number: $number) {
      issues(states: $states, first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} } }
    }
  }
}`

// `query` matches titles loosely: the exact one is picked from the answer.
const MILESTONE_NUMBERS = `query($owner: String!, $name: String!, $title: String!) {
  repository(owner: $owner, name: $name) { milestones(first: 100, query: $title, states: [OPEN, CLOSED]) { nodes { number title } } }
}`

const MILESTONE_TASKS = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    milestone(number: $number) {
      issues(first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} comments(last: 10) { nodes { body ${AUTHOR} } } } }
    }
  }
}`

const SUB_ISSUES = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { subIssues(first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} } } }
  }
}`

const ISSUE_BRIEF = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { title body ${AUTHOR} } }
}`

const CARD_REF = 'number title state stateReason repository { nameWithOwner }'

const ISSUE_CARD = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      id number title state stateReason body ${AUTHOR}
      repository { nameWithOwner }
      subIssuesSummary { total }
      parent { ${CARD_REF} }
      blockedBy(first: 50) { nodes { ${CARD_REF} } }
      blocking(first: 50) { nodes { ${CARD_REF} } }
      labels(first: 50) { nodes { name } }
      milestone { number title dueOn }
      comments(first: 100) { nodes { ${AUTHOR} createdAt body } }
    }
  }
}`

const ISSUE_STATE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { id state } }
}`

const CLOSE_ISSUE = `mutation($id: ID!) {
  closeIssue(input: { issueId: $id, stateReason: COMPLETED }) { issue { state } }
}`

const ISSUE_COMMENTS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { comments(last: 100) { nodes { id body ${AUTHOR} } } } }
}`

const VISIBILITY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { isPrivate }
}`

const ADD_COMMENT = `mutation($id: ID!, $body: String!) {
  addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { id } } }
}`

const CREATE_CONTEXT = `query($owner: String!, $name: String!, $label: String!, $number: Int!, $withIssue: Boolean!) {
  repository(owner: $owner, name: $name) {
    id
    label(name: $label) { id }
    issue(number: $number) @include(if: $withIssue) { milestone { id } }
  }
}`

const CREATE_ISSUE = `mutation($input: CreateIssueInput!) {
  createIssue(input: $input) { issue { number } }
}`

const ISSUE_MILESTONES = `query($owner: String!, $name: String!, $number: Int!, $like: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { id milestone { id } }
    like: issue(number: $like) { milestone { id } }
  }
}`

const SET_MILESTONE = `mutation($id: ID!, $milestone: ID!) {
  updateIssue(input: { id: $id, milestoneId: $milestone }) { issue { number } }
}`

const MILESTONE_CHOICES = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { milestone { id title dueOn closed } }
    milestones(states: OPEN, first: 100) { nodes { id title dueOn } }
  }
}`

const MOVE_MILESTONE = `mutation($id: ID!, $milestone: ID) {
  updateIssue(input: { id: $id, milestoneId: $milestone }) { issue { number } }
}`

const REPOSITORY_LABELS = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) { labels(first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { id name description } } }
}`

const DESCRIBE_LABEL = `mutation($id: ID!, $description: String) {
  updateLabel(input: { id: $id, description: $description }) { label { id } }
}`

/** The longest description of a label GitHub takes. */
const LABEL_DESCRIPTION = 100

const OPEN_MILESTONES = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { milestones(states: OPEN, first: 100) { nodes { title } } }
}`

export async function connectGithub(
  settings: GithubSettings,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
  log: (line: string) => void = console.log,
): Promise<TaskSource> {
  const repos = new RepoMap(settings.projects)
  const skipped = new Skipped(log)

  async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const response = await trackedFetch(fetchImpl, API, {
      method: 'POST',
      headers: { authorization: `bearer ${settings.token}`, 'content-type': 'application/json', 'user-agent': 'even-keel' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs),
    }, '/graphql')
    // A 2xx body that breaks off mid-read is a network failure, not an empty answer.
    const body = (await response.json().catch((error: unknown) => {
      if (response.ok) throw new Error(`github: the answer could not be read: ${errorText(error)}`, { cause: error })
      return {}
    })) as { data?: T | null; errors?: GraphqlError[]; message?: string }
    if (!response.ok) {
      throw limitOfResponse('github', response, body.message ?? '') ?? new GithubHttpError(response.status, `github: HTTP ${response.status}${body.message ? `: ${body.message}` : ''}`)
    }
    const failed = (body.errors ?? []).filter((error) => error.type !== 'NOT_FOUND')
    const limited = failed.find((error) => error.type === 'RATE_LIMITED')
    if (limited !== undefined) throw new TrackerRateLimited(`github: ${limited.message}`, untilOf(response.headers))
    if (failed.length > 0 || body.data == null) {
      throw new Error(`github: ${(failed.length > 0 ? failed : (body.errors ?? [])).map((error) => error.message).join('; ') || 'empty answer'}`)
    }
    return body.data
  }

  function repoOf(project: string): Repo {
    const repo = repos.repoOf(project)
    if (repo === undefined) throw new Error(`github: project ${project} has no repository in even-keel.config.json`)
    return repo
  }

  /** The repository of the tasks whose ids start with `key`. */
  function repoOfTasks(key: string): Repo {
    const repo = repos.repoOfKey(key)
    if (repo === undefined) throw new Error(`github: no project with the key ${key} has a repository in even-keel.config.json`)
    return repo
  }

  async function collect<T = GithubIssue>(
    query: string,
    variables: Record<string, unknown>,
    pick: (data: { repository: Record<string, unknown> | null }) => Connection<T> | null | undefined,
    what: string,
  ): Promise<T[]> {
    const issues: T[] = []
    let after: string | null = null
    do {
      const connection = pick(await graphql(query, { ...variables, after }))
      if (connection == null) throw new TrackerNotFound(`github: ${what} not found or the token cannot see it`)
      issues.push(...connection.nodes)
      after = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null
    } while (after !== null)
    return issues
  }

  async function issueOf<T>(id: string, query: string): Promise<{ repo: Repo; issue: T }> {
    const parsed = parseTaskId(id)
    if (parsed === null) throw new Error(`github: ${id} is not a task id`)
    const repo = repoOfTasks(parsed.project)
    const data = await graphql<{ repository: { issue: T | null } | null }>(query, { ...repo, number: parsed.number })
    const issue = data.repository?.issue
    if (issue == null) throw new TrackerNotFound(`github: issue ${id} not found in ${repo.owner}/${repo.name}`)
    return { repo, issue }
  }

  /** A comment's file, with the token or without; the HTTP status when GitHub gives none. */
  async function fetchUpload(link: string, withToken: boolean): Promise<TaskFile | number> {
    const headers: Record<string, string> = { 'user-agent': 'even-keel' }
    if (withToken) headers.authorization = `bearer ${settings.token}`
    const response = await trackedFetch(fetchImpl, link, { headers, signal: AbortSignal.timeout(timeoutMs) }, '/uploads/[redacted]')
    if (!response.ok || response.body === null) {
      await response.body?.cancel()
      return response.status
    }
    const size = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    return { type: response.headers.get('content-type') ?? '', size: Number.isNaN(size) ? null : size, body: response.body }
  }

  /**
   * A comment's file on the contract of `ImportFile.read`: the token goes only to GitHub's own upload hosts. A
   * fine-grained token gets no upload of a private repository (401, 403 or 404), so then the comment's signed link is
   * fetched, with no token (BTN-652); a file the token gets nothing of and no text links signed is `gone` too.
   * 429, 5xx and the network throw, and so does an upload with no signed form the token may not read.
   */
  async function readUpload(id: string, file: string): Promise<TaskFile | ImportGone> {
    if (!UPLOADS.test(file)) return { gone: 'the link is not an upload of GitHub' }
    const upload = uploadId(file)
    const direct = await fetchUpload(file, true)
    if (typeof direct !== 'number') return direct
    const refused = `the token got HTTP ${direct} for ${file.split('?')[0]}`
    if (direct !== 401 && direct !== 403 && !fileGone(direct)) throw new GithubHttpError(direct, `github: ${refused}`)
    if (upload === null) {
      if (fileGone(direct)) return { gone: refused }
      throw new GithubHttpError(direct, `github: ${refused}`)
    }
    const signed = await signedUpload(id, upload)
    if ('gone' in signed) return signed
    const found = await fetchUpload(signed.link, false)
    if (typeof found !== 'number') return found
    if (fileGone(found)) return { gone: `its signed link got HTTP ${found}` }
    throw new GithubHttpError(found, `github: the signed link of ${upload} got HTTP ${found}`)
  }

  /**
   * The signed link of an upload in the `body_html` of the task's description or its comments, read now: a signed link
   * lives minutes. A description that is gone leaves the comments to look in; any other failure throws.
   */
  async function signedUpload(id: string, upload: string): Promise<{ link: string } | ImportGone> {
    const parsed = parseTaskId(id)
    if (parsed === null) return { gone: `${id} is not a task id` }
    const repo = repoOfTasks(parsed.project)
    const issue = `${repo.owner}/${repo.name}#${parsed.number}`
    const base = `https://api.github.com/repos/${repo.owner}/${repo.name}/issues/${parsed.number}`
    const html = (url: string, path: string) =>
      trackedFetch(fetchImpl, url, {
        headers: { authorization: `bearer ${settings.token}`, accept: 'application/vnd.github.html+json', 'user-agent': 'even-keel' },
        signal: AbortSignal.timeout(timeoutMs),
      }, path)
    const own = await html(base, '/repos/issues')
    if (own.ok) {
      const link = signedLink(((await own.json()) as { body_html?: string }).body_html ?? '', upload)
      if (link !== null) return { link }
    } else {
      await own.body?.cancel()
      if (!fileGone(own.status)) throw new GithubHttpError(own.status, `github: ${issue} got HTTP ${own.status}`)
    }
    let page: string | null = `${base}/comments?per_page=100`
    while (page !== null) {
      const response = await html(page, '/repos/issues/comments')
      if (!response.ok) {
        await response.body?.cancel()
        const failed = `the comments of ${issue} got HTTP ${response.status}`
        if (fileGone(response.status)) return { gone: failed }
        throw new GithubHttpError(response.status, `github: ${failed}`)
      }
      for (const comment of (await response.json()) as { body_html?: string }[]) {
        const link = signedLink(comment.body_html ?? '', upload)
        if (link !== null) return { link }
      }
      page = nextPage(response.headers.get('link'))
    }
    return { gone: 'the token got no file and neither the description nor a comment links it signed' }
  }

  const labelsOf = (repo: Repo) =>
    collect<NamedLabel & DescribedLabel>(REPOSITORY_LABELS, { ...repo }, (data) => data.repository?.labels as Connection<NamedLabel & DescribedLabel>, `${repo.owner}/${repo.name}`)

  /** The text changes of outsiders' open issues by task id (BTN-1124), read apart: an outsider's issue is rare, the history is long. */
  async function editsOf(repo: Repo, issues: GithubIssue[]): Promise<Map<string, TextEdit>> {
    const found = new Map<string, TextEdit>()
    for (let start = 0; start < issues.length; start += EDITS_BATCH) {
      const batch = issues.slice(start, start + EDITS_BATCH)
      const parts = batch.map((issue) => `i${issue.number}: issue(number: ${issue.number}) { author { login } ${EDITS} }`)
      const data = await graphql<{ repository: Record<string, GithubEdits | null> | null }>(
        `query($owner: String!, $name: String!) {\nrepository(owner: $owner, name: $name) {\n${parts.join('\n')}\n}\n}`,
        { ...repo },
      )
      for (const issue of batch) {
        const read = data.repository?.[`i${issue.number}`]
        const edit = read == null ? undefined : textEditOf(read)
        if (edit !== undefined) found.set(repos.idOf(issue), edit)
      }
    }
    return found
  }

  const { viewer } = await graphql<{ viewer: { login: string } }>('query { viewer { login } }')
  const trusted = (who: GithubAuthored) => trustedAuthor(who.authorAssociation, who.author?.login, viewer.login)

  const source: TaskSource = {
    async chainTasks(project, open) {
      const repo = repoOf(project)
      const slug = `${repo.owner}/${repo.name}`
      const isOpen = (issue: GithubIssue) => open(githubStatus(issue.state, issue.stateReason))
      const openIssues = (
        await collect(REPOSITORY_ISSUES, { ...repo, states: statesOf(GITHUB_STATUSES.filter(open)) }, (data) => data.repository?.issues as Connection<GithubIssue>, slug)
      ).filter(isOpen)
      const milestones = [...new Set(openIssues.filter((issue) => issue.subIssuesSummary.total === 0).flatMap((issue) => (issue.milestone === null ? [] : [issue.milestone.number])))]
      const closedStates = statesOf(GITHUB_STATUSES.filter((status) => !open(status)))
      const closedIssues = await Promise.all(
        milestones.map((number) =>
          collect(
            MILESTONE_ISSUES,
            { ...repo, number, states: closedStates },
            (data) => (data.repository?.milestone as { issues: Connection<GithubIssue> } | null)?.issues,
            `milestone ${number} of ${slug}`,
          ),
        ),
      )
      const tasks = [...openIssues, ...closedIssues.flat().filter((issue) => !isOpen(issue))].map((issue) => toTrackerTask(issue, repos, trusted))
      const edits = await editsOf(repo, openIssues.filter((issue) => toTrackerTask(issue, repos, trusted).outsider === true))
      return { tasks: tasks.map((task) => (edits.has(task.id) ? { ...task, edited: edits.get(task.id)! } : task)), statuses: GITHUB_STATUSES.map((status) => status.name) }
    },

    async search(project, text, limit, descriptions = false, among) {
      // Search cannot ask by number: among given tasks, a full page of the open issues.
      const size = among ? PAGE : limit
      const repo = repoOf(project)
      const number = numberIn(text, repos.projectKey(project))
      const words = text.replace(/"/g, ' ').trim()
      // One request: the title (and body) search and, for a number, that issue itself, whatever its title.
      const query = `query($q: String!, $first: Int!) {
  search(query: $q, type: ISSUE, first: $first) { edges { textMatches { property fragment } node { ... on Issue { ${ISSUE} } } } }
  ${number === null ? '' : `repository(owner: ${JSON.stringify(repo.owner)}, name: ${JSON.stringify(repo.name)}) { issue(number: ${number}) { ${ISSUE} } }`}
}`
      type Edge = { textMatches?: { property: string; fragment: string }[] | null; node: GithubIssue | Record<string, never> }
      const data = await graphql<{ search: { edges: Edge[] }; repository?: { issue: GithubIssue | null } | null }>(query, {
        q: `repo:${repo.owner}/${repo.name} is:issue ${among ? 'is:open ' : ''}in:${descriptions ? 'title,body' : 'title'} "${words}"`,
        first: Math.min(PAGE, Math.max(1, size)),
      })
      const exact = data.repository?.issue ?? null
      const found = data.search.edges.filter((edge): edge is Edge & { node: GithubIssue } => 'number' in edge.node && edge.node.number !== exact?.number)
      const fragmentOf = (edge: Edge) => (descriptions ? edge.textMatches?.find((match) => match.property === 'body')?.fragment : undefined)
      return [...(exact === null ? [] : [{ node: exact }]), ...found].slice(0, size).map((edge) => {
        const fragment = fragmentOf(edge)
        return { ...toTrackerTask(edge.node, repos, trusted), ...(fragment !== undefined && { description: fragment }) }
      })
    },

    async closedPage(project, open, { after, limit, uncounted = [] }) {
      const repo = repoOf(project)
      const states = statesOf(GITHUB_STATUSES.filter((status) => !open(status)))
      if (states.length === 0) return { total: 0, tasks: [], next: null }
      const labeled = uncounted.length > 0
      const data = await graphql<{ repository: { issues: Connection<GithubIssue> & { totalCount: number }; uncounted?: { totalCount: number } } | null }>(labeled ? CLOSED_ISSUES_UNCOUNTED : CLOSED_ISSUES, {
        ...repo,
        states,
        first: Math.min(PAGE, Math.max(1, limit)),
        after,
        ...(labeled && { labels: [...uncounted] }),
      })
      const issues = data.repository?.issues
      if (issues == null) throw new TrackerNotFound(`github: ${repo.owner}/${repo.name} not found or the token cannot see it`)
      return {
        total: Math.max(0, issues.totalCount - (data.repository?.uncounted?.totalCount ?? 0)),
        tasks: issues.nodes.filter((issue) => !open(githubStatus(issue.state, issue.stateReason))).map((issue) => toTrackerTask(issue, repos, trusted)),
        next: issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null,
      }
    },

    async tasks(ids) {
      const wanted = new Map<string, { repo: Repo; numbers: Set<number> }>()
      for (const id of ids) {
        const parsed = parseTaskId(id)
        const repo = parsed === null ? undefined : repos.repoOfKey(parsed.project)
        if (parsed === null || repo === undefined) continue
        const entry = wanted.get(parsed.project) ?? { repo, numbers: new Set<number>() }
        entry.numbers.add(parsed.number)
        wanted.set(parsed.project, entry)
      }
      if (wanted.size === 0) return []
      const parts = [...wanted.values()].map(({ repo, numbers }, index) => {
        const issues = [...numbers].map((number) => `i${number}: issue(number: ${number}) { ${ISSUE} }`).join('\n')
        return `r${index}: repository(owner: ${JSON.stringify(repo.owner)}, name: ${JSON.stringify(repo.name)}) {\n${issues}\n}`
      })
      const data = await graphql<Record<string, Record<string, GithubIssue | null> | null>>(`query {\n${parts.join('\n')}\n}`)
      return Object.values(data).flatMap((repository): TrackerTask[] =>
        Object.values(repository ?? {}).flatMap((issue) => (issue === null ? [] : [toTrackerTask(issue, repos, trusted)])),
      )
    },

    async brief(id) {
      const { issue } = await issueOf<{ title: string; body: string | null } & GithubAuthored>(id, ISSUE_BRIEF)
      const outsider = issue.authorAssociation !== undefined && !trusted(issue)
      return { title: issue.title, description: issue.body ?? '', ...(outsider ? { outsider: issue.author?.login ?? '' } : {}) }
    },

    async card(id) {
      const { issue } = await issueOf<GithubCardIssue>(id, ISSUE_CARD)
      const children = issue.subIssuesSummary.total === 0 ? [] : await source.children!(id)
      return { ...toCard(issue, repos, trusted), subtasks: children.map(subtaskRef) }
    },

    async complete(id) {
      const { issue } = await issueOf<{ id: string; state: IssueState }>(id, ISSUE_STATE)
      if (issue.state === 'CLOSED') return false
      await graphql(CLOSE_ISSUE, { id: issue.id })
      return true
    },

    async children(id) {
      const parsed = parseTaskId(id)
      if (parsed === null) throw new Error(`github: ${id} is not a task id`)
      const repo = repoOfTasks(parsed.project)
      const issues = await collect(
        SUB_ISSUES,
        { ...repo, number: parsed.number },
        (data) => (data.repository?.issue as { subIssues: Connection<GithubIssue> } | null | undefined)?.subIssues,
        `issue ${id} in ${repo.owner}/${repo.name}`,
      )
      return issues.map((issue) => toTrackerTask(issue, repos, trusted))
    },

    closingRef(id) {
      const parsed = parseTaskId(id)
      const repo = parsed === null ? undefined : repos.repoOfKey(parsed.project)
      return repo === undefined ? null : `${repo.owner}/${repo.name}#${parsed!.number}`
    },

    async comment(id, body) {
      const { issue } = await issueOf<{ id: string }>(id, ISSUE_STATE)
      const data = await graphql<{ addComment: { commentEdge: { node: { id: string } } } }>(ADD_COMMENT, { id: issue.id, body })
      return data.addComment.commentEdge.node.id
    },

    async commentsAfter(id, after) {
      const { repo, issue } = await issueOf<{ comments: { nodes: ({ id: string; body: string } & Authored)[] } }>(id, ISSUE_COMMENTS)
      const passed = commentsAfterId(issue.comments.nodes, after).filter((node) => {
        if (trusted(node)) return true
        const author = node.author === null ? 'a deleted account' : node.author.login
        skipped.note(node.id, `github: ${id}: the comment ${node.id} of ${author} is skipped: its author is not a collaborator of ${repo.owner}/${repo.name}`)
        return false
      })
      return passed.map((node) => ({ id: node.id, body: node.body, files: uploadsIn(node.body) }))
    },

    async isPublic(project) {
      const repo = repoOf(project)
      const { repository } = await graphql<{ repository: { isPrivate: boolean } | null }>(VISIBILITY, { ...repo })
      if (repository === null) throw new TrackerNotFound(`github: ${repo.owner}/${repo.name} not found or the token cannot see it`)
      return !repository.isPrivate
    },

    // An open issue is the ready status; the priority goes on as the label `priority: <level>` when the repository has it.
    async create(task) {
      const repo = repoOf(task.project)
      const key = repos.projectKey(task.project)!
      const source = task.milestoneOf === null ? null : parseTaskId(task.milestoneOf)
      const number = source !== null && source.project === key ? source.number : null
      const context = await graphql<{
        repository: { id: string; label: { id: string } | null; issue?: { milestone: { id: string } | null } | null } | null
      }>(CREATE_CONTEXT, { ...repo, label: `priority: ${task.priority}`, number: number ?? 0, withIssue: number !== null })
      const repository = context.repository
      if (repository === null) throw new TrackerNotFound(`github: ${repo.owner}/${repo.name} not found or the token cannot see it`)
      const milestoneId = repository.issue?.milestone?.id
      const input = {
        repositoryId: repository.id,
        title: task.title,
        body: task.description,
        ...(repository.label === null ? {} : { labelIds: [repository.label.id] }),
        ...(milestoneId === undefined ? {} : { milestoneId }),
      }
      const data = await graphql<{ createIssue: { issue: { number: number } } }>(CREATE_ISSUE, { input })
      return `${key}-${data.createIssue.issue.number}`
    },

    // A milestone belongs to a repository: a task of another project gives none.
    async setMilestone(id, milestoneOf) {
      const like = parseTaskId(milestoneOf)
      if (like === null || like.project !== parseTaskId(id)?.project) return false
      const { repository } = await graphql<{
        repository: { issue: { id: string; milestone: { id: string } | null } | null; like: { milestone: { id: string } | null } | null } | null
      }>(ISSUE_MILESTONES, { ...repoOfTasks(like.project), number: parseTaskId(id)!.number, like: like.number })
      const issue = repository?.issue
      if (issue == null) throw new TrackerNotFound(`github: issue ${id} not found`)
      const milestone = repository?.like?.milestone
      if (issue.milestone !== null || milestone == null) return false
      await graphql(SET_MILESTONE, { id: issue.id, milestone: milestone.id })
      return true
    },

    async milestones(id) {
      type Choice = { id: string; title: string; dueOn: string | null }
      const parsed = parseTaskId(id)
      if (parsed === null) throw new Error(`github: ${id} is not a task id`)
      const repo = repoOfTasks(parsed.project)
      const { repository } = await graphql<{
        repository: { issue: { milestone: (Choice & { closed: boolean }) | null } | null; milestones: { nodes: Choice[] } } | null
      }>(MILESTONE_CHOICES, { ...repo, number: parsed.number })
      const issue = repository?.issue
      if (repository == null || issue == null) throw new TrackerNotFound(`github: issue ${id} not found in ${repo.owner}/${repo.name}`)
      const own = issue.milestone
      const choices = [...repository.milestones.nodes, ...(own?.closed ? [own] : [])]
      return {
        current: own?.id ?? null,
        choices: choices.map((each) => ({ id: each.id, label: each.title, targetDate: each.dueOn === null ? null : Date.parse(each.dueOn) })),
      }
    },

    async moveMilestone(id, milestone) {
      const { issue } = await issueOf<{ id: string }>(id, ISSUE_STATE)
      await graphql(MOVE_MILESTONE, { id: issue.id, milestone })
    },

    async milestoneTasks(project, milestone) {
      const repo = repoOf(project)
      const { repository } = await graphql<{ repository: { milestones: { nodes: { number: number; title: string }[] } } | null }>(MILESTONE_NUMBERS, {
        ...repo,
        title: milestone,
      })
      const found = repository?.milestones.nodes.find((each) => each.title === milestone)
      if (found === undefined) return []
      const issues = (await collect(
        MILESTONE_TASKS,
        { ...repo, number: found.number },
        (data) => (data.repository?.milestone as { issues: Connection<GithubIssue> } | null)?.issues,
        `milestone ${found.number} of ${repo.owner}/${repo.name}`,
      )) as (GithubIssue & { comments: { nodes: ({ body: string } & Authored)[] } })[]
      return issues.map((issue) => ({ ...toTrackerTask(issue, repos, trusted), lastComment: issue.comments.nodes.findLast(trusted)?.body ?? null }))
    },

    async vocabulary(project) {
      const repo = repoOf(project)
      const labels = await labelsOf(repo)
      const { repository } = await graphql<{ repository: { milestones: { nodes: { title: string }[] } } | null }>(OPEN_MILESTONES, { ...repo })
      return { statuses: [...GITHUB_STATUSES], labels: labels.map((label) => label.name), ...meaningsOf(labels), milestones: (repository?.milestones.nodes ?? []).map((each) => each.title) }
    },

    async relabel(id, change) {
      const query = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
        repository(owner: $owner, name: $name) { issue(number: $number) {
          id labels(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id name } }
        } }
      }`
      const { repo, issue } = await issueOf<{ id: string; labels: Connection<NamedLabel> }>(id, query)
      const current = [...issue.labels.nodes]
      let after = issue.labels.pageInfo.hasNextPage ? issue.labels.pageInfo.endCursor : null
      while (after !== null) {
        const page = await graphql<{ repository: { issue: { labels: Connection<NamedLabel> } } }>(query, { ...repo, number: parseTaskId(id)!.number, after })
        current.push(...page.repository.issue.labels.nodes)
        after = page.repository.issue.labels.pageInfo.hasNextPage ? page.repository.issue.labels.pageInfo.endCursor : null
      }
      const catalog: NamedLabel[] = []
      let repositoryId = ''
      do {
        const page: { repository: { id: string; labels: Connection<NamedLabel> } } = await graphql(`query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) { id labels(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id name } } }
        }`, { ...repo, after })
        repositoryId = page.repository.id
        catalog.push(...page.repository.labels.nodes)
        after = page.repository.labels.pageInfo.hasNextPage ? page.repository.labels.pageInfo.endCursor : null
      } while (after !== null)
      const selected = await resolveLabels(current, change, catalog, async (name) => {
        const result = await graphql<{ createLabel: { label: NamedLabel } }>(`mutation($repository: ID!, $name: String!) {
          createLabel(input: { repositoryId: $repository, name: $name, color: "808080" }) { label { id name } }
        }`, { repository: repositoryId, name })
        return result.createLabel.label
      })
      const result = await graphql<{ updateIssue: { issue: { labels: Connection<NamedLabel> } } }>(`mutation($id: ID!, $labels: [ID!]) {
        updateIssue(input: { id: $id, labelIds: $labels }) { issue { labels(first: 100) { pageInfo { hasNextPage endCursor } nodes { name } } } }
      }`, { id: issue.id, labels: selected.map((label) => label.id) })
      const saved = [...result.updateIssue.issue.labels.nodes]
      after = result.updateIssue.issue.labels.pageInfo.hasNextPage ? result.updateIssue.issue.labels.pageInfo.endCursor : null
      while (after !== null) {
        const page: { repository: { issue: { labels: Connection<NamedLabel> } } } = await graphql(query, { ...repo, number: parseTaskId(id)!.number, after })
        saved.push(...page.repository.issue.labels.nodes)
        after = page.repository.issue.labels.pageInfo.hasNextPage ? page.repository.issue.labels.pageInfo.endCursor : null
      }
      return saved.map((label) => label.name)
    },

    // A file of a comment is its upload link, read by `readUpload`; for the page any failure is a file not given.
    async file(id, file) {
      if (!UPLOADS.test(file)) return null
      const upload = uploadId(file)
      const unavailable = (reason: string) => {
        log(`github: ${id}: ${upload === null ? 'a comment file' : `the comment file ${upload}`} is not available: ${reason}`)
        return null
      }
      try {
        const found = await readUpload(id, file)
        return 'gone' in found ? unavailable(found.gone) : found
      } catch (error) {
        return unavailable((error as Error).message)
      }
    },

    async importSource(project) {
      return githubImport({
        graphql,
        repo: repoOf(project),
        repos,
        viewer: viewer.login,
        async download(id, link) {
          const file = await readUpload(id, link)
          if ('gone' in file) return file
          const chunks: Uint8Array[] = []
          for await (const chunk of file.body) chunks.push(chunk)
          return { type: file.type, bytes: new Uint8Array(Buffer.concat(chunks)) }
        },
      })
    },

    close: async () => {},
  }
  source.editor = githubEditor({
    graphql,
    async rest<T>(path: string): Promise<T> {
      const response = await trackedFetch(fetchImpl, `https://api.github.com${path}`, {
        headers: { authorization: `bearer ${settings.token}`, accept: 'application/vnd.github+json', 'user-agent': 'even-keel' },
        signal: AbortSignal.timeout(timeoutMs),
      }, '/repos/issues')
      if (!response.ok) {
        const message = await response.json().then((body: { message?: string }) => body.message ?? '', () => '')
        throw limitOfResponse('github', response, message) ?? new GithubHttpError(response.status, `github: HTTP ${response.status} reading recent issues`)
      }
      return await response.json() as T
    },
    repos,
    async list(project) {
      const repo = repoOf(project)
      const issues = await collect(REPOSITORY_ISSUES, { ...repo, states: ['OPEN', 'CLOSED'] }, (data) => data.repository?.issues as Connection<GithubIssue>, `${repo.owner}/${repo.name}`)
      return issues.map((issue) => toTrackerTask(issue, repos, trusted))
    },
    relabel: (id, change) => source.relabel!(id, change),
    comment: (id, body) => source.comment!(id, body),
  })
  source.editor.describeLabels = async (project, meanings) => {
    for (const { label, description } of undescribed(await labelsOf(repoOf(project)), meanings, LABEL_DESCRIPTION)) await graphql(DESCRIBE_LABEL, { id: label.id, description })
  }
  return source
}

function statesOf(statuses: readonly TaskStatus[]): IssueState[] {
  const states = new Set(statuses.map((status): IssueState => (status.category === 'ToDo' ? 'OPEN' : 'CLOSED')))
  return (['OPEN', 'CLOSED'] as const).filter((state) => states.has(state))
}
