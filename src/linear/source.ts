import { sameName } from '../chain/rules.js'
import { fail } from '../notice/notice.js'
import { commentsAfterId, linkedFiles } from '../tracker/comments.js'
import { trackedFetch } from '../tracker/diagnostics.js'
import { labelKey, meaningsOf, resolveLabels, undescribed, type DescribedLabel, type NamedLabel } from '../tracker/labels.js'
import { limitOfResponse, TrackerRateLimited, untilOf } from '../tracker/rate-limit.js'
import { subtaskRef } from '../tracker/card.js'
import { numberIn, parseTaskId, uniqueStatuses, type TaskPriority, type TrackerTask } from '../tracker/model.js'
import { fileGone } from '../tracker/import.js'
import { TrackerNotFound, type TaskFile, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { graphqlBody } from './answer.js'
import { LINEAR_PRIORITY, linearEditor, teamMilestones } from './editor.js'
import { ESTIMATION_FIELDS, linearScale, type LinearEstimation } from './estimate.js'
import { linearImport } from './import.js'
import { LinearHttpError } from './transient.js'
import { LINEAR_UPLOADS, backlogState, linearPlace, linearStatus, milestoneOf, readyState, toCard, toTrackerTask, type LinearAttachment, type LinearCardIssue, type LinearIssue, type LinearMilestone, type LinearState, type TeamStateDoc } from './model.js'

export interface LinearSettings {
  token: string
  /** The place of each project by its id: its key and its `linear` value, a project of the team by name (`linearPlace`). */
  projects: Readonly<Record<string, TrackerPlace>>
}

export interface LinearSource extends TaskSource {
  /** The workspace part of the issue links: `https://linear.app/<urlKey>/issue/ENG-1`. */
  urlKey: string
  /** The page of each Linear project a project narrows its team to, by the project's id, once its tasks were read. */
  projectUrls: ReadonlyMap<string, string>
}

interface Connection<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: T[]
}

interface TeamState extends LinearState {
  id: string
}

type IssueFilter = Record<string, unknown>

const API = 'https://api.linear.app/graphql'
const PAGE = 50
const BY_ID_CHUNK = 50
const CLOSED_TYPES = new Set(['completed', 'canceled', 'duplicate'])

// Linear rejects a query whose estimated complexity is over 10000, and a list without `first` counts as 50.
const ISSUE = `id identifier title priority completedAt canceledAt updatedAt
  state { name type }
  parent { identifier }
  children(first: 25) { nodes { id } }
  inverseRelations(first: 25) { nodes { type issue { identifier } } }
  labels(first: 25) { nodes { name } }
  projectMilestone { id name targetDate sortOrder project { id } }`

const TEAM = `query($team: String!) {
  team(id: $team) { id ${ESTIMATION_FIELDS} states(first: 100) { nodes { id name type } } }
}`

const TEAM_PROJECT = `query($team: String!, $project: String!) {
  team(id: $team) {
    id ${ESTIMATION_FIELDS} states(first: 100) { nodes { id name type } }
    projects(first: 1, filter: { name: { eqIgnoreCase: $project } }) { nodes { id url } }
  }
}`

const ISSUES = `query($filter: IssueFilter!, $after: String) {
  issues(first: ${PAGE}, after: $after, filter: $filter) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} } }
}`

// Linear archives closed issues after a while; a parent counts those children too.
const CHILDREN = `query($filter: IssueFilter!, $after: String) {
  issues(first: ${PAGE}, after: $after, filter: $filter, includeArchived: true) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE} } }
}`

// Which end of `comments` is the newest is not checked live: both ends are taken and compared.
const MILESTONE_ISSUES = `query($filter: IssueFilter!, $after: String) {
  issues(first: ${PAGE}, after: $after, filter: $filter) {
    pageInfo { hasNextPage endCursor }
    nodes { ${ISSUE} oldest: comments(first: 1) { nodes { body createdAt } } newest: comments(last: 1) { nodes { body createdAt } } }
  }
}`

type CommentNode = { body: string; createdAt: string }
type MilestoneIssue = LinearIssue & { oldest: { nodes: CommentNode[] }; newest: { nodes: CommentNode[] } }

const ISSUE_BRIEF = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) { nodes { title description } }
}`

const ISSUE_STATE = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) {
    nodes { id state { type } team { states(first: 20, filter: { type: { eq: "completed" } }) { nodes { id position } } } }
  }
}`

const CARD_REF = 'identifier title state { name type }'

const ISSUE_CARD = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) {
    nodes {
      identifier title description priority estimate
      team { ${ESTIMATION_FIELDS} }
      state { name type }
      parent { ${CARD_REF} }
      relations(first: 25) { nodes { type relatedIssue { ${CARD_REF} } } }
      inverseRelations(first: 25) { nodes { type issue { ${CARD_REF} } } }
      labels(first: 25) { nodes { name } }
      projectMilestone { name targetDate sortOrder project { id } }
      comments(first: 100) { nodes { user { name } createdAt body } }
      attachments(first: ${PAGE}) { pageInfo { hasNextPage endCursor } nodes { title url } }
    }
  }
}`

const ISSUE_READY = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) {
    nodes { id state { name type } team { states(first: 100) { nodes { id name type position } } } }
  }
}`

const ISSUE_ATTACHMENTS = `query($filter: IssueFilter!, $after: String) {
  issues(first: 1, filter: $filter) {
    nodes { attachments(first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { title url } } }
  }
}`

// The states of every team the key sees, for the profile's status moves (BTN-554).
const WORKFLOW_STATES = `query($after: String) {
  workflowStates(first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { name type } }
}`

const MOVE_ISSUE = `mutation($id: String!, $state: String!) {
  issueUpdate(id: $id, input: { stateId: $state }) { success }
}`

const ISSUE_ID = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) { nodes { id } }
}`

const ISSUE_COMMENTS = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) { nodes { comments(first: 100) { nodes { id body createdAt } } } }
}`

const ADD_COMMENT = `mutation($id: String!, $body: String!) {
  commentCreate(input: { issueId: $id, body: $body }) { success comment { id } }
}`

const ISSUE_PLACE = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) { nodes { id project { id } projectMilestone { id } } }
}`

const MILESTONE_CHOICES = `query($filter: IssueFilter!) {
  issues(first: 1, filter: $filter) { nodes { projectMilestone { id } project { projectMilestones(first: 100) { nodes { id name targetDate sortOrder project { id } } } } } }
}`

const PLACE_ISSUE = `mutation($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success }
}`

// A workspace label has no team. A group only gathers labels and cannot go on an issue itself.
const TEAM_LABELS = `query($team: ID!, $after: String) {
  issueLabels(first: ${PAGE}, after: $after, filter: { or: [{ team: { id: { eq: $team } } }, { team: { null: true } }] }) {
    pageInfo { hasNextPage endCursor } nodes { id name description isGroup team { id } }
  }
}`

const DESCRIBE_LABEL = `mutation($id: String!, $description: String!) {
  issueLabelUpdate(id: $id, input: { description: $description }) { success }
}`

interface TeamLabel extends NamedLabel, DescribedLabel {
  name: string
  isGroup: boolean
  /** `null` — a label of the workspace. */
  team?: { id: string } | null
}

const CREATE_ISSUE = `mutation($input: IssueCreateInput!) {
  issueCreate(input: $input) { success issue { identifier } }
}`


const PROJECT_CREATOR = `query($id: String!) { project(id: $id) { creator { id } } }`

const FILE_UPLOAD = `mutation($contentType: String!, $filename: String!, $size: Int!) {
  fileUpload(contentType: $contentType, filename: $filename, size: $size) { success uploadFile { uploadUrl assetUrl headers { key value } } }
}`

export async function connectLinear(settings: LinearSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<LinearSource> {
  const projectUrls = new Map<string, string>()

  async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const response = await trackedFetch(fetchImpl, API, {
      method: 'POST',
      headers: { authorization: settings.token, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs),
    }, '/graphql')
    const body = await graphqlBody<{ data: T | null; errors: { message: string; extensions?: { code?: string } }[] }>(response)
    const errors = (body.errors ?? []).map((error) => error.message).join('; ')
    // Linear answers its limits with HTTP 400 and the code RATELIMITED, the reset in its headers.
    if ((body.errors ?? []).some((error) => error.extensions?.code === 'RATELIMITED')) throw new TrackerRateLimited(`linear: ${errors}`, untilOf(response.headers))
    const limited = response.ok ? null : limitOfResponse('linear', response, errors)
    if (limited !== null) throw limited
    if (!response.ok) throw new LinearHttpError(response.status, `linear: HTTP ${response.status}${errors ? `: ${errors}` : ''}`)
    if (errors || body.data == null) throw new Error(`linear: ${errors || 'empty answer'}`)
    return body.data
  }

  /** An upload of Linear's, with the key; the HTTP status when Linear gives no file. */
  async function fetchUpload(link: string): Promise<TaskFile | number> {
    const response = await trackedFetch(fetchImpl, link, { headers: { authorization: settings.token }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' }, '/uploads/[redacted]')
    if (!response.ok || response.body === null) {
      await response.body?.cancel()
      return response.status
    }
    const size = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    return { type: response.headers.get('content-type') ?? '', size: Number.isNaN(size) ? null : size, body: response.body }
  }

  async function collect<T extends LinearIssue = LinearIssue>(filter: IssueFilter, query = ISSUES): Promise<T[]> {
    const issues: T[] = []
    let after: string | null = null
    do {
      const { issues: connection }: { issues: Connection<T> } = await graphql(query, { filter, after })
      issues.push(...connection.nodes)
      after = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null
    } while (after !== null)
    return issues
  }

  /** The team and the Linear project of an Even Keel project; one missing from `projects` is taken for a team key. */
  const placeOf = (key: string) => {
    const place = settings.projects[key]
    return place === undefined ? linearPlace(key, undefined) : linearPlace(place.key, place.value)
  }

  async function teamOf(key: string): Promise<{ id: string; states: TeamState[]; project?: string; estimation: LinearEstimation }> {
    const { team: teamKey, project } = placeOf(key)
    type Team = LinearEstimation & { id: string; states: { nodes: TeamState[] }; projects?: { nodes: { id: string; url: string }[] } }
    let team: Team | null
    try {
      ;({ team } = await graphql<{ team: Team | null }>(project === null ? TEAM : TEAM_PROJECT, project === null ? { team: teamKey } : { team: teamKey, project }))
    } catch (error) {
      if (error instanceof TrackerRateLimited) throw error
      throw new Error(`linear: team ${teamKey}: ${(error as Error).message.replace(/^linear: /, '')}`)
    }
    if (team === null) throw new TrackerNotFound(`linear: team ${teamKey} not found or the key cannot see it`)
    const estimation = { issueEstimationType: team.issueEstimationType, issueEstimationExtended: team.issueEstimationExtended }
    if (project === null) return { id: team.id, states: team.states.nodes, estimation }
    const found = team.projects?.nodes[0]
    if (found === undefined) throw new Error(`linear: team ${teamKey} has no project "${project}"`)
    projectUrls.set(key, `${found.url}/issues`)
    return { id: team.id, states: team.states.nodes, project: found.id, estimation }
  }

  function byNumber(id: string): IssueFilter {
    const parsed = parseTaskId(id)
    if (parsed === null) throw new Error(`linear: ${id} is not a task id`)
    return { team: { key: { eq: parsed.project } }, number: { eq: parsed.number } }
  }

  async function oneIssue<T>(id: string, query: string): Promise<T> {
    const { issues } = await graphql<{ issues: { nodes: T[] } }>(query, { filter: byNumber(id) })
    const issue = issues.nodes[0]
    if (issue === undefined) throw new TrackerNotFound(`linear: issue ${id} not found or the key cannot see it`)
    return issue
  }

  async function moveState(id: string, pick: typeof readyState) {
    const issue = await oneIssue<{ id: string; state: LinearState; team: { states: { nodes: TeamStateDoc[] } } }>(id, ISSUE_READY)
    const state = pick(issue.state, issue.team.states.nodes)
    if (state === null) return null
    const { issueUpdate } = await graphql<{ issueUpdate: { success: boolean } }>(MOVE_ISSUE, { id: issue.id, state: state.id })
    if (!issueUpdate.success) throw new Error(`linear: ${id} was not moved to ${state.id}`)
    return linearStatus(state)
  }

  /** The labels of the team and of the workspace that can go on an issue. */
  async function teamLabels(team: string): Promise<TeamLabel[]> {
    const labels: TeamLabel[] = []
    let after: string | null = null
    do {
      const { issueLabels }: { issueLabels: Connection<TeamLabel> } = await graphql(TEAM_LABELS, { team, after })
      labels.push(...issueLabels.nodes.filter((label) => !label.isGroup))
      after = issueLabels.pageInfo.hasNextPage ? issueLabels.pageInfo.endCursor : null
    } while (after !== null)
    return labels
  }

  const { organization } = await graphql<{ organization: { urlKey: string } }>('query { organization { urlKey } }')

  const source: LinearSource = {
    urlKey: organization.urlKey,
    projectUrls,

    async chainTasks(key, open) {
      const team = await teamOf(key)
      const statesWhere = (wanted: boolean) => team.states.filter((state) => open(linearStatus(state)) === wanted).map((state) => state.id)
      const scope: IssueFilter = { team: { id: { eq: team.id } } }
      const openIssues = await collect({ ...scope, state: { id: { in: statesWhere(true) } }, ...(team.project === undefined ? {} : { project: { id: { eq: team.project } } }) })
      const milestones = [...new Set(openIssues.filter((issue) => issue.children.nodes.length === 0).flatMap((issue) => (issue.projectMilestone === null ? [] : [issue.projectMilestone.id])))]
      const closedStates = statesWhere(false)
      const closedIssues = milestones.length === 0 || closedStates.length === 0 ? [] : await collect({ ...scope, state: { id: { in: closedStates } }, projectMilestone: { id: { in: milestones } } })
      return { tasks: [...openIssues, ...closedIssues].map(toTrackerTask), statuses: team.states.map((state) => state.name) }
    },

    async tasks(ids) {
      const numbers = new Map<string, Set<number>>()
      for (const id of ids) {
        const parsed = parseTaskId(id)
        if (parsed === null) continue
        numbers.set(parsed.project, (numbers.get(parsed.project) ?? new Set()).add(parsed.number))
      }
      const filters = [...numbers].flatMap(([key, wanted]) => {
        const list = [...wanted]
        return Array.from({ length: Math.ceil(list.length / BY_ID_CHUNK) }, (_, index) => ({
          team: { key: { eq: key } },
          number: { in: list.slice(index * BY_ID_CHUNK, (index + 1) * BY_ID_CHUNK) },
        }))
      })
      if (filters.length === 0) return []
      const params = filters.map((_, index) => `$f${index}: IssueFilter!`).join(', ')
      const parts = filters.map((_, index) => `t${index}: issues(first: ${BY_ID_CHUNK}, filter: $f${index}) { nodes { ${ISSUE} } }`)
      const data = await graphql<Record<string, { nodes: LinearIssue[] }>>(
        `query(${params}) {\n${parts.join('\n')}\n}`,
        Object.fromEntries(filters.map((filter, index) => [`f${index}`, filter])),
      )
      return Object.values(data).flatMap((connection): TrackerTask[] => connection.nodes.map(toTrackerTask))
    },

    // A filter, not `searchIssues`: that one matches comments too, and the bar matches the title and the description alone.
    async search(key, text, limit, descriptions = false, among) {
      const { team, project } = placeOf(key)
      const number = numberIn(text, team)
      const needle = text.trim()
      const filter: IssueFilter = {
        team: { key: { eq: team } },
        ...(project !== null && { project: { name: { eq: project } } }),
        ...(among && { number: { in: among.flatMap((id) => numberIn(id, team) ?? []) } }),
        or: [
          { title: { containsIgnoreCase: needle } },
          ...(descriptions ? [{ description: { containsIgnoreCase: needle } }] : []),
          ...(number === null ? [] : [{ number: { eq: number } }]),
        ],
      }
      const { issues } = await graphql<{ issues: { nodes: (LinearIssue & { description?: string | null })[] } }>(
        `query($filter: IssueFilter!, $first: Int!) { issues(first: $first, filter: $filter, orderBy: updatedAt) { nodes { ${ISSUE}${descriptions ? ' description' : ''} } } }`,
        { filter, first: among ? PAGE : Math.min(PAGE, Math.max(1, limit)) },
      )
      return issues.nodes.map((issue) => ({ ...toTrackerTask(issue), ...(descriptions && { description: issue.description ?? '' }) }))
    },

    async brief(id) {
      const issue = await oneIssue<{ title: string; description: string | null }>(id, ISSUE_BRIEF)
      return { title: issue.title, description: issue.description ?? '' }
    },

    async card(id) {
      type WithFiles = LinearCardIssue & { attachments?: Connection<LinearAttachment> }
      // Asked alongside, not by the card's own count: the card's `children` would leave out the archived ones.
      const [issue, children] = await Promise.all([oneIssue<WithFiles>(id, ISSUE_CARD), source.children!(id)])
      let files = issue.attachments
      const nodes = [...(files?.nodes ?? [])]
      while (files?.pageInfo.hasNextPage && files.pageInfo.endCursor !== null) {
        const next = await graphql<{ issues: { nodes: WithFiles[] } }>(ISSUE_ATTACHMENTS, { filter: byNumber(id), after: files.pageInfo.endCursor })
        const found = next.issues.nodes[0]
        if (found === undefined) throw new TrackerNotFound(`linear: issue ${id} not found or the key cannot see it`)
        files = found.attachments
        nodes.push(...(files?.nodes ?? []))
      }
      return { ...toCard({ ...issue, attachments: { nodes } }), subtasks: children.map(subtaskRef) }
    },

    async children(id) {
      return (await collect({ parent: byNumber(id) }, CHILDREN)).map(toTrackerTask)
    },

    ready: (id) => moveState(id, readyState),
    unready: (id) => moveState(id, backlogState),
    moveTo: (id, name) => moveState(id, (_current, states) => states.find((state) => sameName(state.name, name)) ?? null),

    async statuses() {
      const states: LinearState[] = []
      let after: string | null = null
      do {
        const { workflowStates }: { workflowStates: Connection<LinearState> } = await graphql(WORKFLOW_STATES, { after })
        states.push(...workflowStates.nodes)
        after = workflowStates.pageInfo.hasNextPage ? workflowStates.pageInfo.endCursor : null
      } while (after !== null)
      return uniqueStatuses(states.map(linearStatus))
    },

    async complete(id, name) {
      const issue =
        name === undefined
          ? await oneIssue<{ id: string; state: { type: string }; team: { states: { nodes: { id: string; position: number }[] } } }>(id, ISSUE_STATE)
          : await oneIssue<{ id: string; state: LinearState; team: { states: { nodes: TeamStateDoc[] } } }>(id, ISSUE_READY)
      if (CLOSED_TYPES.has(issue.state.type)) return false
      const done =
        name === undefined
          ? [...issue.team.states.nodes].sort((a, b) => a.position - b.position)[0]
          : (issue.team.states.nodes as TeamStateDoc[]).find((state) => state.type === 'completed' && sameName(state.name, name))
      if (done === undefined) throw new Error(`linear: the team of ${id} has no completed state${name === undefined ? '' : ` "${name}"`}`)
      const { issueUpdate } = await graphql<{ issueUpdate: { success: boolean } }>(MOVE_ISSUE, { id: issue.id, state: done.id })
      if (!issueUpdate.success) throw new Error(`linear: ${id} was not moved to ${done.id}`)
      return true
    },

    async comment(id, body) {
      const issue = await oneIssue<{ id: string }>(id, ISSUE_ID)
      const { commentCreate } = await graphql<{ commentCreate: { success: boolean; comment: { id: string } | null } }>(ADD_COMMENT, { id: issue.id, body })
      if (!commentCreate.success || commentCreate.comment === null) throw new Error(`linear: the comment on ${id} was not created`)
      return commentCreate.comment.id
    },

    async commentsAfter(id, after) {
      const issue = await oneIssue<{ comments: { nodes: { id: string; body: string; createdAt: string }[] } }>(id, ISSUE_COMMENTS)
      const comments = [...issue.comments.nodes]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map((node) => ({ id: node.id, body: node.body, files: linkedFiles(node.body, LINEAR_UPLOADS) }))
      return commentsAfterId(comments, after)
    },

    // The ready status is the team's first `unstarted` state; the project and the milestone are those of `milestoneOf`.
    async create(task) {
      const team = await teamOf(task.project)
      const state = team.states.find((each) => each.type === 'unstarted')
      if (state === undefined) throw new Error(`linear: team ${placeOf(task.project).team} has no unstarted state`)
      const place =
        task.milestoneOf === null
          ? null
          : (await graphql<{ issues: { nodes: { project: { id: string } | null; projectMilestone: { id: string } | null }[] } }>(ISSUE_PLACE, { filter: byNumber(task.milestoneOf) })).issues.nodes[0] ?? null
      const project = place?.project?.id ?? team.project
      const input = {
        teamId: team.id,
        title: task.title,
        description: task.description,
        priority: LINEAR_PRIORITY[task.priority],
        stateId: state.id,
        ...(project === undefined ? {} : { projectId: project }),
        ...(place?.projectMilestone == null ? {} : { projectMilestoneId: place.projectMilestone.id }),
      }
      const { issueCreate } = await graphql<{ issueCreate: { success: boolean; issue: { identifier: string } | null } }>(CREATE_ISSUE, { input })
      if (!issueCreate.success || issueCreate.issue === null) throw new Error(`linear: the issue in ${placeOf(task.project).team} was not created`)
      return issueCreate.issue.identifier
    },

    // A milestone belongs to a project: an issue without a project gets it with the milestone, an issue of another project is left alone.
    async setMilestone(id, milestoneOf) {
      type Place = { id: string; project: { id: string } | null; projectMilestone: { id: string } | null }
      const issue = await oneIssue<Place>(id, ISSUE_PLACE)
      if (issue.projectMilestone !== null) return false
      const like = await oneIssue<Place>(milestoneOf, ISSUE_PLACE)
      if (like.project === null || like.projectMilestone === null) return false
      if (issue.project !== null && issue.project.id !== like.project.id) return false
      const input = { ...(issue.project === null ? { projectId: like.project.id } : {}), projectMilestoneId: like.projectMilestone.id }
      const { issueUpdate } = await graphql<{ issueUpdate: { success: boolean } }>(PLACE_ISSUE, { id: issue.id, input })
      if (!issueUpdate.success) throw new Error(`linear: ${id} was not put into the milestone of ${milestoneOf}`)
      return true
    },

    // Linear's milestones have no closed state: all of the project's are offered.
    async milestones(id) {
      type Choice = LinearMilestone & { id: string }
      const issue = await oneIssue<{ projectMilestone: { id: string } | null; project: { projectMilestones: { nodes: Choice[] } } | null }>(id, MILESTONE_CHOICES)
      return {
        current: issue.projectMilestone?.id ?? null,
        choices: (issue.project?.projectMilestones.nodes ?? []).map((each) => ({
          id: each.id,
          ...milestoneOf(each)!,
        })),
      }
    },

    async moveMilestone(id, milestone) {
      const issue = await oneIssue<{ id: string }>(id, ISSUE_ID)
      const { issueUpdate } = await graphql<{ issueUpdate: { success: boolean } }>(PLACE_ISSUE, { id: issue.id, input: { projectMilestoneId: milestone } })
      if (!issueUpdate.success) throw new Error(`linear: the milestone of ${id} was not changed`)
    },

    async milestoneTasks(key, milestone) {
      const team = await teamOf(key)
      const filter: IssueFilter = {
        team: { id: { eq: team.id } },
        projectMilestone: { name: { eq: milestone } },
        ...(team.project === undefined ? {} : { project: { id: { eq: team.project } } }),
      }
      const issues = await collect<MilestoneIssue>(filter, MILESTONE_ISSUES)
      return issues.map((issue) => ({ ...toTrackerTask(issue), lastComment: newestBody([...issue.oldest.nodes, ...issue.newest.nodes]) }))
    },

    async vocabulary(key) {
      const team = await teamOf(key)
      const labels = await teamLabels(team.id)
      const milestones = [...new Set((await teamMilestones(graphql, team.id, team.project)).map((each) => each.name))]
      return { statuses: team.states.map(linearStatus), labels: [...new Set(labels.map((label) => label.name))], ...meaningsOf(labels), milestones, estimate: linearScale(team.estimation) !== null }
    },

    async relabel(id, change) {
      type Labeled = { id: string; team: { id: string }; labels: Connection<NamedLabel> }
      const query = `query($filter: IssueFilter!, $after: String) { issues(filter: $filter, first: 1) {
        nodes { id team { id } labels(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id name } } }
      } }`
      const issue = await oneIssue<Labeled>(id, query)
      const current = [...issue.labels.nodes]
      let after = issue.labels.pageInfo.hasNextPage ? issue.labels.pageInfo.endCursor : null
      while (after !== null) {
        const page = await graphql<{ issues: { nodes: Labeled[] } }>(query, { filter: byNumber(id), after })
        const labels = page.issues.nodes[0]!.labels
        current.push(...labels.nodes)
        after = labels.pageInfo.hasNextPage ? labels.pageInfo.endCursor : null
      }
      const catalog: NamedLabel[] = []
      const groups = new Map<string, string>()
      do {
        const page: { issueLabels: Connection<NamedLabel & { isGroup: boolean }> } = await graphql(TEAM_LABELS, { team: issue.team.id, after })
        for (const label of page.issueLabels.nodes) {
          if (label.isGroup) groups.set(labelKey(label.name), label.name)
          else catalog.push(label)
        }
        after = page.issueLabels.pageInfo.hasNextPage ? page.issueLabels.pageInfo.endCursor : null
      } while (after !== null)
      // Linear refuses a group on an issue, and a new label under a group's name: refused here before anything is written.
      const usable = new Set([...current, ...catalog].map((label) => labelKey(label.name)))
      const group = change.add.map(labelKey).find((key) => groups.has(key) && !usable.has(key))
      if (group !== undefined) throw fail('task.labelGroup', { task: id, label: groups.get(group)! })
      const selected = await resolveLabels(current, change, catalog, async (name) => {
        const result = await graphql<{ issueLabelCreate: { success: boolean; issueLabel: NamedLabel } }>(`mutation($input: IssueLabelCreateInput!) {
          issueLabelCreate(input: $input) { success issueLabel { id name } }
        }`, { input: { name, teamId: issue.team.id } })
        if (!result.issueLabelCreate.success) throw new Error('linear: label creation refused')
        return result.issueLabelCreate.issueLabel
      })
      const result = await graphql<{ issueUpdate: { success: boolean; issue: { labels: Connection<NamedLabel> } } }>(`mutation($id: String!, $labels: [String!]!) {
        issueUpdate(id: $id, input: { labelIds: $labels }) { success issue { labels(first: 100) { pageInfo { hasNextPage endCursor } nodes { name } } } }
      }`, { id: issue.id, labels: selected.map((label) => label.id) })
      if (!result.issueUpdate.success) throw new Error('linear: label update refused')
      const saved = [...result.issueUpdate.issue.labels.nodes]
      after = result.issueUpdate.issue.labels.pageInfo.hasNextPage ? result.issueUpdate.issue.labels.pageInfo.endCursor : null
      while (after !== null) {
        const page: { issues: { nodes: Labeled[] } } = await graphql(query, { filter: byNumber(id), after })
        const labels = page.issues.nodes[0]!.labels
        saved.push(...labels.nodes)
        after = labels.pageInfo.hasNextPage ? labels.pageInfo.endCursor : null
      }
      return saved.map((label) => label.name)
    },

    // A file of a comment is its upload link; the key goes only to Linear's upload host.
    async file(_id, file) {
      if (!LINEAR_UPLOADS.test(file)) return null
      const found = await fetchUpload(file)
      return typeof found === 'number' ? null : found
    },

    // The Linear project's creator is the user; a whole team names none.
    async importSource(key) {
      const team = await teamOf(key)
      const { team: teamKey, project } = placeOf(key)
      const [{ viewer }, creator] = await Promise.all([
        graphql<{ viewer: { id: string } }>('query { viewer { id } }'),
        team.project === undefined
          ? null
          : graphql<{ project: { creator: { id: string } | null } | null }>(PROJECT_CREATOR, { id: team.project }).then((data) => data.project?.creator?.id ?? null),
      ])
      return linearImport({
        graphql,
        filter: { team: { id: { eq: team.id } }, ...(team.project === undefined ? {} : { project: { id: { eq: team.project } } }) },
        team: team.id,
        ...(team.project === undefined ? {} : { project: team.project }),
        place: project === null ? teamKey : `${teamKey}/${project}`,
        scale: linearScale(team.estimation),
        viewer: viewer.id,
        user: creator,
        // On the contract of `ImportFile.read`: a status that is not 404 or 410 stops the import, unlike the page's `file`.
        async download(id, link) {
          if (!LINEAR_UPLOADS.test(link)) return { gone: 'the link is not an upload of Linear' }
          const file = await fetchUpload(link)
          if (typeof file === 'number') {
            if (fileGone(file)) return { gone: `the upload got HTTP ${file}` }
            throw new LinearHttpError(file, `linear: ${id}: an upload got HTTP ${file}`)
          }
          const chunks: Uint8Array[] = []
          for await (const chunk of file.body) chunks.push(chunk)
          return { type: file.type, bytes: new Uint8Array(Buffer.concat(chunks)) }
        },
      })
    },

    close: async () => {},
  }
  source.editor = linearEditor({
    graphql,
    teamOf,
    async list(key) {
      const team = await teamOf(key)
      const issues = await collect({ team: { id: { eq: team.id } }, ...(team.project === undefined ? {} : { project: { id: { eq: team.project } } }) })
      return issues.map(toTrackerTask)
    },
    relabel: (id, change) => source.relabel!(id, change),
    comment: (id, body) => source.comment!(id, body),
    // Linear signs a storage URL for the bytes: the PUT carries the signed headers, never the key.
    async upload(file) {
      type Signed = { fileUpload: { success: boolean; uploadFile: { uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[] } | null } }
      const { fileUpload } = await graphql<Signed>(FILE_UPLOAD, { contentType: file.type, filename: file.name, size: file.bytes.byteLength })
      if (!fileUpload.success || fileUpload.uploadFile === null) throw new Error(`linear: no upload URL for ${file.name}`)
      const { uploadUrl, assetUrl, headers } = fileUpload.uploadFile
      const response = await trackedFetch(fetchImpl, uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': file.type, 'cache-control': 'public, max-age=31536000', ...Object.fromEntries(headers.map((each) => [each.key, each.value])) },
        body: Buffer.from(file.bytes),
        signal: AbortSignal.timeout(timeoutMs),
      }, '/upload/[signed]')
      if (!response.ok) throw new LinearHttpError(response.status, `linear: the upload of ${file.name} failed: HTTP ${response.status}`)
      return assetUrl
    },
  })
  source.editor.describeLabels = async (key, meanings) => {
    const team = await teamOf(key)
    // A label of the workspace serves every team: it stays as it is.
    const own = (await teamLabels(team.id)).filter((label) => label.team != null)
    for (const { label, description } of undescribed(own, meanings)) await graphql(DESCRIBE_LABEL, { id: label.id, description })
  }
  return source
}

function newestBody(comments: CommentNode[]): string | null {
  const newest = comments.reduce<CommentNode | null>((kept, each) => (kept === null || Date.parse(each.createdAt) > Date.parse(kept.createdAt) ? each : kept), null)
  return newest?.body ?? null
}
