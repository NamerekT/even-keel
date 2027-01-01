import type { TaskUpload } from '../tracker/editor.js'
import { numberIn, type TaskStatus, type TrackerTask } from '../tracker/model.js'
import { TrackerNotFound, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { hulyClient, type HulyPackage } from './client.js'
import { collabUpdater } from './collab.js'
import { colorlessFetcher, withoutBlankColors } from './colors.js'
import { authOf, type HulyCredentials } from './credentials.js'
import { hulyEditor, parentsUnder, type HulyFullIssue, type HulyNewIssue } from './editor.js'
import { tracker } from './ids.js'
import { hulyImport, storageNotFound } from './import.js'
import { quietModelNoise } from './quiet.js'
import { relabelHuly, type HulyLabelClient } from './labels.js'
import {
  answersAfter,
  cardLinks,
  closingStatus,
  componentsOf,
  hulyPriority,
  hulyStatuses,
  ISSUE_CLASS,
  labeled,
  latestMessages,
  milestonesOf,
  missingBlockers,
  namedStatus,
  backlogStatus,
  readyStatus,
  toCard,
  toStatus,
  todoStatus,
  toTasks,
  vocabularyOf,
  type HulyAttachmentDoc,
  type HulyComponentDoc,
  type HulyIssueDoc,
  type HulyLabelDoc,
  type HulyMilestoneDoc,
  type HulyStatusDoc,
} from './model.js'

type Query = Record<string, unknown>
type FullIssue = HulyFullIssue

interface ChatMessageDoc {
  _id: string
  /** The issue of a comment, the comment of a reply in its thread. */
  attachedTo?: string
  message: string
  createdBy?: string
  createdOn: number
}

interface PlatformClient extends HulyLabelClient {
  /** With `total`, the array carries how many the query finds whatever the `limit` (Huly's `FindResult`). */
  findAll<T>(
    cls: string,
    query: Query,
    options?: { projection?: Record<string, 1>; sort?: Record<string, 1 | -1>; limit?: number; total?: boolean },
  ): Promise<T[] & { total?: number }>
  findOne<T>(cls: string, query: Query, options?: { sort?: Record<string, 1 | -1> }): Promise<T | undefined>
  updateDoc(cls: string, space: string, id: string, update: Record<string, unknown>, retrieve?: boolean): Promise<unknown>
  addCollection(
    cls: string,
    space: string,
    attachedTo: string,
    attachedToClass: string,
    collection: string,
    attributes: Record<string, unknown>,
    id?: string,
  ): Promise<string>
  fetchMarkup(cls: string, id: string, attribute: string, markup: string, format: 'markdown' | 'markup'): Promise<string>
  uploadMarkup(cls: string, id: string, attribute: string, markup: string, format: 'markdown'): Promise<string>
  getAccount(): Promise<{ primarySocialId: string }>
  close(): Promise<void>
}

interface StorageClient {
  get(file: string): Promise<AsyncIterable<Uint8Array>>
  put(objectName: string, bytes: Buffer, contentType: string, size?: number): Promise<{ _id?: string }>
}

interface ApiClientModule {
  connect(url: string, options: Record<string, unknown>): Promise<PlatformClient>
  connectStorage(url: string, options: Record<string, unknown>): Promise<StorageClient>
  NodeWebSocketFactory: unknown
}

interface HulyModules {
  api: ApiClientModule
  generateId(): string
  makeRank(prev: string | undefined, next: string | undefined): string
  markupToJSON(markup: string): unknown
  jsonToMarkup(json: unknown): string
  markupToMarkdown(markup: unknown, options?: { refUrl: string; imageUrl: string }): string
  markdownToMarkup(markdown: string, options?: { refUrl: string; imageUrl: string }): unknown
}

const require = (name: HulyPackage): unknown => hulyClient.require(name)

/** Loaded on the first connection, not on import: a service without a Huly profile never loads the client. */
function hulyModules(): HulyModules {
  const { generateId } = require('@hcengineering/core') as Pick<HulyModules, 'generateId'>
  const { makeRank } = require('@hcengineering/rank') as Pick<HulyModules, 'makeRank'>
  const { markupToJSON, jsonToMarkup } = require('@hcengineering/text-core') as Pick<HulyModules, 'markupToJSON' | 'jsonToMarkup'>
  const { markupToMarkdown, markdownToMarkup } = require('@hcengineering/text-markdown') as Pick<HulyModules, 'markupToMarkdown' | 'markdownToMarkup'>
  return { api: require('@hcengineering/api-client') as ApiClientModule, generateId, makeRank, markupToJSON, jsonToMarkup, markupToMarkdown, markdownToMarkup }
}

const TAG_REFERENCE = 'tags:class:TagReference'
const TAG_ELEMENT = 'tags:class:TagElement'
const PROJECT_TYPE = 'task:class:ProjectType'
const CHAT_MESSAGE = 'chunter:class:ChatMessage'
/** A reply in a comment's thread: attached to the comment, not to the issue. */
const THREAD_MESSAGE = 'chunter:class:ThreadMessage'
const ATTACHMENT = 'attachment:class:Attachment'
const SOCIAL_IDENTITY = 'contact:class:SocialIdentity'
const PERSON = 'contact:class:Person'
const SPACE_OF_SPACES = 'core:space:Space'
const REF_FIELDS = { identifier: 1, title: 1, status: 1 } as const

const ISSUE_FIELDS = {
  identifier: 1,
  title: 1,
  status: 1,
  blockedBy: 1,
  parents: 1,
  milestone: 1,
  priority: 1,
  subIssues: 1,
  labels: 1,
  estimation: 1,
  component: 1,
  modifiedOn: 1,
} as const
const MILESTONE_FIELDS = { label: 1, targetDate: 1 } as const
/** Huly's `MilestoneStatus.Completed` and `Canceled`. */
const CLOSED_MILESTONES = [2, 3]
const LABEL_FIELDS = { attachedTo: 1, title: 1 } as const
const ATTACHMENT_FIELDS = { attachedTo: 1, file: 1, name: 1, type: 1, size: 1, modifiedOn: 1, createdOn: 1 } as const

export interface HulySource extends TaskSource {
  /** The internal `_id` of each project read so far, by its identifier: the project's page is addressed by it. */
  projectIds: ReadonlyMap<string, string>
}

/**
 * `projects` — the place of each project by its id: its `huly` value names its Huly project, else its key does. A
 * project missing from it is taken for a Huly project's identifier.
 */
export async function connectHuly(credentials: HulyCredentials, timeoutMs: number, projects: Readonly<Record<string, TrackerPlace>> = {}): Promise<HulySource> {
  const account = authOf(credentials)
  const { api, generateId, makeRank, markupToJSON, jsonToMarkup, markupToMarkdown, markdownToMarkup } = hulyModules()
  quietModelNoise()
  const client = await api.connect(credentials.url, {
    ...account,
    socketFactory: api.NodeWebSocketFactory,
    connectionTimeout: timeoutMs,
  })
  const fetchMarkup = colorlessFetcher(client, { markupToJSON, markupToMarkdown })
  const messageText = (message: string) => markupToMarkdown(withoutBlankColors(markupToJSON(message)))

  const findStatuses = () => client.findAll<HulyStatusDoc>(tracker.class.IssueStatus, {})
  const findIssues = (query: Query) => client.findAll<HulyIssueDoc>(tracker.class.Issue, query, { projection: ISSUE_FIELDS })
  const findAttachments = (query: Query) => client.findAll<HulyAttachmentDoc>(ATTACHMENT, query, { projection: ATTACHMENT_FIELDS })
  const repliesTo = async (comments: { _id: string }[]): Promise<ChatMessageDoc[]> =>
    comments.length === 0 ? [] : client.findAll<ChatMessageDoc>(THREAD_MESSAGE, { attachedTo: { $in: comments.map((doc) => doc._id) } })

  let storage: Promise<StorageClient> | null = null
  // The storage token may expire while the service runs: a failed call connects anew once; a file it has not is no failure of the token.
  async function withStorage<T>(work: (each: StorageClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      storage ??= api.connectStorage(credentials.url, account)
      try {
        return await work(await storage)
      } catch (error) {
        if (storageNotFound(error)) throw error
        storage = null
        if (attempt > 0) throw error
      }
    }
  }
  const readFile = (file: string) => withStorage((each) => each.get(file))

  /** Uploads the files and attaches them to an issue or a comment, as Huly's own client does (BTN-895). */
  async function attachFiles(space: string, attachedTo: string, attachedToClass: string, files: readonly TaskUpload[]): Promise<void> {
    for (const file of files) {
      const name = generateId()
      const blob = await withStorage((each) => each.put(name, Buffer.from(file.bytes), file.type, file.bytes.length))
      const attributes = { name: file.name, file: blob._id ?? name, type: file.type, size: file.bytes.length, lastModified: Date.now() }
      await client.addCollection(ATTACHMENT, space, attachedTo, attachedToClass, 'attachments', attributes)
    }
  }

  async function findIssue(identifier: string): Promise<FullIssue> {
    const issue = await client.findOne<FullIssue>(tracker.class.Issue, { identifier })
    if (issue === undefined) throw new TrackerNotFound(`huly: issue ${identifier} not found`)
    return issue
  }

  async function projectStatuses(space: string): Promise<string[] | null> {
    const project = await client.findOne<{ type?: string }>(tracker.class.Project, { _id: space })
    if (project?.type === undefined) return null
    const type = await client.findOne<{ statuses?: { _id: string }[] }>(PROJECT_TYPE, { _id: project.type })
    return type?.statuses?.map((status) => status._id) ?? null
  }

  async function moveStatus(identifier: string, pick: typeof readyStatus): Promise<TaskStatus | null> {
    const issue = await findIssue(identifier)
    const [statuses, allowed] = await Promise.all([findStatuses(), projectStatuses(issue.space)])
    const status = pick(issue.status, statuses, allowed)
    if (status === null) return null
    await client.updateDoc(tracker.class.Issue, issue.space, issue._id, { status: status._id })
    return toStatus(status)
  }

  async function peopleOf(socialIds: string[]): Promise<Map<string, string>> {
    if (socialIds.length === 0) return new Map()
    const identities = await client.findAll<{ _id: string; attachedTo: string }>(
      SOCIAL_IDENTITY,
      { _id: { $in: [...new Set(socialIds)] } },
      { projection: { attachedTo: 1 } },
    )
    const persons = await client.findAll<{ _id: string; name: string }>(
      PERSON,
      { _id: { $in: [...new Set(identities.map((doc) => doc.attachedTo))] } },
      { projection: { name: 1 } },
    )
    const nameOf = new Map(persons.map((doc) => [doc._id, doc.name]))
    return new Map(identities.flatMap((doc) => (nameOf.has(doc.attachedTo) ? [[doc._id, nameOf.get(doc.attachedTo)!]] : [])))
  }

  async function resolve(issues: HulyIssueDoc[], statuses: HulyStatusDoc[]): Promise<TrackerTask[]> {
    const missing = missingBlockers(issues)
    const planned = milestonesOf(issues)
    const tagged = labeled(issues)
    const parts = componentsOf(issues)
    const [blockers, milestones, labels, components] = await Promise.all([
      missing.length === 0
        ? []
        : client.findAll<HulyIssueDoc>(tracker.class.Issue, { _id: { $in: missing } }, { projection: { identifier: 1 } }),
      planned.length === 0
        ? []
        : client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { _id: { $in: planned } }, { projection: MILESTONE_FIELDS }),
      tagged.length === 0
        ? []
        : client.findAll<HulyLabelDoc>(TAG_REFERENCE, { attachedTo: { $in: tagged } }, { projection: LABEL_FIELDS }),
      parts.length === 0
        ? []
        : client.findAll<HulyComponentDoc>(tracker.class.Component, { _id: { $in: parts } }, { projection: { label: 1 } }),
    ])
    return toTasks(issues, statuses, new Map(blockers.map((doc) => [doc._id, doc.identifier])), milestones, labels, components)
  }

  const projectIds = new Map<string, string>()
  async function spaceOf(project: string): Promise<{ _id: string; identifier: string; createdBy?: string }> {
    const place = projects[project]
    const identifier = place === undefined ? project : (place.value ?? place.key)
    const space = await client.findOne<{ _id: string; identifier: string; createdBy?: string }>(tracker.class.Project, { identifier })
    if (space === undefined) throw new TrackerNotFound(`huly: project ${identifier} not found`)
    projectIds.set(identifier, space._id)
    return space
  }

  // A comment's files are its own attachments; adding each counts it in the comment's `attachments`.
  async function comment(identifier: string, body: string, files: readonly TaskUpload[] = []): Promise<string> {
    const issue = await findIssue(identifier)
    const message = jsonToMarkup(markdownToMarkup(body))
    const id = await client.addCollection(CHAT_MESSAGE, issue.space, issue._id, tracker.class.Issue, 'comments', { message, attachments: 0 })
    await attachFiles(issue.space, id, CHAT_MESSAGE, files)
    return id
  }

  async function addIssue(space: { _id: string; identifier: string }, issue: HulyNewIssue): Promise<{ id: string; identifier: string }> {
    const last = await client.findOne<{ rank?: string }>(tracker.class.Issue, { space: space._id }, { sort: { rank: -1 } })
    // The project's issue counter is taken the way Huly's own client takes it.
    const taken = (await client.updateDoc(tracker.class.Project, SPACE_OF_SPACES, space._id, { $inc: { sequence: 1 } }, true)) as { object?: { sequence?: number } }
    const number = taken.object?.sequence
    if (number === undefined) throw new Error(`huly: project ${space.identifier} gave no issue number`)
    const id = issue.id ?? generateId()
    const identifier = `${space.identifier}-${number}`
    const description = await client.uploadMarkup(tracker.class.Issue, id, 'description', issue.description, 'markdown')
    const { parent } = issue
    // A sub-issue is added to its parent's `subIssues`, which counts it, and carries the chain of its parents.
    await client.addCollection(
      tracker.class.Issue,
      space._id,
      parent?._id ?? tracker.ids.NoParent,
      tracker.class.Issue,
      'subIssues',
      {
        title: issue.title,
        description,
        status: issue.status,
        number,
        kind: tracker.taskTypes.Issue,
        identifier,
        priority: hulyPriority(issue.priority),
        assignee: null,
        component: issue.component ?? null,
        milestone: issue.milestone,
        estimation: issue.estimation ?? 0,
        remainingTime: issue.estimation ?? 0,
        reportedTime: 0,
        reports: 0,
        subIssues: 0,
        parents: parent === null ? [] : parentsUnder(parent),
        childInfo: [],
        dueDate: null,
        rank: makeRank(last?.rank, undefined),
      },
      id,
    )
    return { id, identifier }
  }

  return {
    projectIds,

    async chainTasks(project, open) {
      const space = await spaceOf(project)
      const statuses = await findStatuses()
      const opened = statuses.filter((doc) => open(toStatus(doc))).map((doc) => doc._id)
      const openIssues = await findIssues({ space: space._id, status: { $in: opened } })
      const milestones = milestonesOf(openIssues.filter((issue) => (issue.subIssues ?? 0) === 0))
      const closedIssues =
        milestones.length === 0 ? [] : await findIssues({ space: space._id, milestone: { $in: milestones }, status: { $nin: opened } })
      const tasks = await resolve([...openIssues, ...closedIssues], statuses)
      return { tasks, statuses: statuses.map((doc) => doc.name) }
    },
    // Huly keeps no closing time and no offset: the page goes by the last change, the cursor is the last row's.
    async closedPage(project, open, { after, limit }) {
      const [space, statuses] = await Promise.all([spaceOf(project), findStatuses()])
      const closed = statuses.filter((doc) => !open(toStatus(doc))).map((doc) => doc._id)
      const query: Query = { space: space._id, status: { $in: closed }, ...(after === null ? {} : { modifiedOn: { $lt: Number(after) } }) }
      const issues = await client.findAll<HulyIssueDoc & { modifiedOn: number }>(tracker.class.Issue, query, {
        projection: { ...ISSUE_FIELDS, modifiedOn: 1 },
        sort: { modifiedOn: -1 },
        limit,
        total: true,
      })
      const planned = [...new Set(issues.flatMap((issue) => (issue.milestone ? [issue.milestone] : [])))]
      const tagged = labeled([...issues])
      // The labels too: the "Outside the chain" archive keeps the tasks an excluding label kept out (BTN-1673).
      const [milestones, labels] = await Promise.all([
        planned.length === 0 ? [] : client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { _id: { $in: planned } }, { projection: MILESTONE_FIELDS }),
        tagged.length === 0 ? [] : client.findAll<HulyLabelDoc>(TAG_REFERENCE, { attachedTo: { $in: tagged } }, { projection: LABEL_FIELDS }),
      ])
      const total = issues.total ?? issues.length
      const last = issues.at(-1)
      return {
        total,
        tasks: toTasks([...issues], statuses, new Map(), milestones, labels).map((task) => ({ ...task, blockedBy: [] })),
        next: last !== undefined && issues.length < total ? String(last.modifiedOn) : null,
      }
    },
    async tasks(identifiers) {
      const [issues, statuses] = await Promise.all([findIssues({ identifier: { $in: identifiers } }), findStatuses()])
      return resolve(issues, statuses)
    },
    // `$like` on the title; the full-text `$search` only with `descriptions`, since it matches more than the title. Its
    // answer has no text of the description (that is a `fetchMarkup` per task): `description: null`, the bar shows a label.
    async search(project, text, limit, descriptions = false, among) {
      const space = await spaceOf(project)
      const number = numberIn(text, space.identifier)
      const pattern = `%${text.trim().replace(/[%_\\]/g, (char) => `\\${char}`)}%`
      const numbers = among?.flatMap((id) => numberIn(id, space.identifier) ?? [])
      const within = { space: space._id, ...(numbers && { number: { $in: numbers } }) }
      const size = numbers?.length ?? limit
      const [titled, numbered, described, statuses] = await Promise.all([
        client.findAll<HulyIssueDoc>(tracker.class.Issue, { ...within, title: { $like: pattern } }, { projection: ISSUE_FIELDS, sort: { modifiedOn: -1 }, limit: size }),
        number === null ? [] : findIssues({ space: space._id, number }),
        descriptions ? client.findAll<HulyIssueDoc>(tracker.class.Issue, { ...within, $search: text.trim() }, { projection: ISSUE_FIELDS, limit: size }) : [],
        findStatuses(),
      ])
      const issues: HulyIssueDoc[] = []
      for (const issue of [...numbered, ...titled, ...described]) if (!issues.some((each) => each._id === issue._id)) issues.push(issue)
      const fromText = new Set(described.map((issue) => issue.identifier))
      const tasks = await resolve(issues.slice(0, size), statuses)
      return tasks.map((task) => (fromText.has(task.id) ? { ...task, description: null } : task))
    },
    async brief(identifier) {
      const issue = await findIssue(identifier)
      const description = issue.description
        ? await fetchMarkup(tracker.class.Issue, issue._id, 'description', issue.description, 'markdown')
        : ''
      return { title: issue.title, description }
    },
    async complete(identifier, name) {
      const issue = await findIssue(identifier)
      const [statuses, allowed] = await Promise.all([findStatuses(), projectStatuses(issue.space)])
      const status = closingStatus(issue.status, statuses, allowed, name)
      if (status === null) return false
      await client.updateDoc(tracker.class.Issue, issue.space, issue._id, { status })
      return true
    },
    moveTo: (identifier, name) => moveStatus(identifier, (_current, statuses, allowed) => namedStatus(name, statuses, allowed)),
    statuses: async () => hulyStatuses(await findStatuses()),
    async children(identifier) {
      const issue = await findIssue(identifier)
      const [issues, statuses] = await Promise.all([findIssues({ attachedTo: issue._id }), findStatuses()])
      return resolve(issues, statuses)
    },
    async card(identifier) {
      const issue = await findIssue(identifier)
      const links = cardLinks(issue)
      const [description, statuses, linked, blocked, milestones, components, labels, messages] = await Promise.all([
        issue.description ? fetchMarkup(tracker.class.Issue, issue._id, 'description', issue.description, 'markdown') : '',
        findStatuses(),
        links.length === 0 ? [] : client.findAll<HulyIssueDoc>(tracker.class.Issue, { _id: { $in: links } }, { projection: REF_FIELDS }),
        client.findAll<HulyIssueDoc>(tracker.class.Issue, { blockedBy: { _id: issue._id, _class: ISSUE_CLASS } }, { projection: REF_FIELDS }),
        issue.milestone
          ? client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { _id: issue.milestone }, { projection: MILESTONE_FIELDS })
          : [],
        issue.component ? client.findAll<HulyComponentDoc>(tracker.class.Component, { _id: issue.component }, { projection: { label: 1 } }) : [],
        client.findAll<HulyLabelDoc>(TAG_REFERENCE, { attachedTo: issue._id }, { projection: LABEL_FIELDS }),
        client.findAll<ChatMessageDoc>(CHAT_MESSAGE, { attachedTo: issue._id }),
      ])
      const replies = await repliesTo(messages)
      const [people, attachments, subIssues] = await Promise.all([
        peopleOf([...messages, ...replies].flatMap((doc) => doc.createdBy ?? [])),
        findAttachments({ attachedTo: { $in: [issue._id, ...messages.map((doc) => doc._id), ...replies.map((doc) => doc._id)] } }),
        // Huly counts an issue's sub-issues on it: a leaf costs no query.
        (issue.subIssues ?? 0) === 0 ? [] : findIssues({ attachedTo: issue._id }).then((docs) => resolve(docs, statuses)),
      ])
      const markdownOf = (doc: ChatMessageDoc) => ({ ...doc, text: messageText(doc.message) })
      return toCard({
        issue,
        description,
        statuses,
        linked: [...linked, ...blocked],
        blocks: blocked.map((doc) => doc._id),
        milestones,
        components,
        labels,
        comments: messages.map(markdownOf),
        replies: replies.map(markdownOf),
        people,
        attachments,
        subIssues,
      })
    },
    async file(identifier, file) {
      const issue = await findIssue(identifier)
      // No projection here: Huly answers a projected query on comments or replies with no documents (BTN-1019).
      const messages = await client.findAll<{ _id: string }>(CHAT_MESSAGE, { attachedTo: issue._id })
      const replies = await repliesTo(messages)
      const [doc] = await findAttachments({ attachedTo: { $in: [issue._id, ...[...messages, ...replies].map((each) => each._id)] }, file })
      if (doc === undefined) return null
      return { type: doc.type ?? '', size: doc.size ?? null, body: await readFile(file) }
    },
    ready: (identifier) => moveStatus(identifier, readyStatus),
    unready: (identifier) => moveStatus(identifier, backlogStatus),

    relabel: async (identifier, change) => relabelHuly(client, await findIssue(identifier), change),
    comment,
    async commentsAfter(identifier, after) {
      const issue = await findIssue(identifier)
      const question = await client.findOne<ChatMessageDoc>(CHAT_MESSAGE, { _id: after })
      if (question === undefined) return []
      const later = await client.findAll<ChatMessageDoc>(CHAT_MESSAGE, { attachedTo: issue._id, createdOn: { $gt: question.createdOn } })
      const messages = answersAfter(question, later, await repliesTo([question, ...later]))
      const attachments = messages.length === 0 ? [] : await findAttachments({ attachedTo: { $in: messages.map((doc) => doc._id) } })
      return messages.map((doc) => ({
        id: doc._id,
        body: messageText(doc.message),
        files: attachments.filter((each) => each.attachedTo === doc._id).map((each) => ({ name: each.name, file: each.file })),
      }))
    },
    async create(task) {
      const space = await spaceOf(task.project)
      const [statuses, allowed, source] = await Promise.all([
        findStatuses(),
        projectStatuses(space._id),
        task.milestoneOf === null ? undefined : client.findOne<{ milestone?: string | null }>(tracker.class.Issue, { identifier: task.milestoneOf }),
      ])
      const { identifier } = await addIssue(space, {
        title: task.title,
        description: task.description,
        status: todoStatus(statuses, allowed)._id,
        priority: task.priority,
        milestone: source?.milestone ?? null,
        parent: null,
      })
      return identifier
    },
    async setMilestone(identifier, milestoneOf) {
      const [issue, like] = await Promise.all([findIssue(identifier), findIssue(milestoneOf)])
      if (issue.milestone || !like.milestone || like.space !== issue.space) return false
      await client.updateDoc(tracker.class.Issue, issue.space, issue._id, { milestone: like.milestone })
      return true
    },
    async milestones(identifier) {
      const issue = await findIssue(identifier)
      const [open, own] = await Promise.all([
        client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { space: issue.space, status: { $nin: CLOSED_MILESTONES } }, { projection: MILESTONE_FIELDS }),
        issue.milestone ? client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { _id: issue.milestone }, { projection: MILESTONE_FIELDS }) : [],
      ])
      const choices = [...open, ...own.filter((doc) => !open.some((each) => each._id === doc._id))]
      return {
        current: issue.milestone || null,
        choices: choices.map((doc) => ({ id: doc._id, label: doc.label, targetDate: doc.targetDate || null })),
      }
    },
    async moveMilestone(identifier, milestone) {
      const issue = await findIssue(identifier)
      if (milestone !== null && (await client.findOne(tracker.class.Milestone, { _id: milestone, space: issue.space })) === undefined) {
        throw new Error(`huly: milestone ${milestone} is not in the project of ${identifier}`)
      }
      await client.updateDoc(tracker.class.Issue, issue.space, issue._id, { milestone })
    },
    async milestoneTasks(project, milestone) {
      const space = await spaceOf(project)
      const milestones = await client.findAll<{ _id: string }>(tracker.class.Milestone, { space: space._id, label: milestone }, { projection: { _id: 1 } })
      if (milestones.length === 0) return []
      const [issues, statuses] = await Promise.all([findIssues({ space: space._id, milestone: { $in: milestones.map((doc) => doc._id) } }), findStatuses()])
      if (issues.length === 0) return []
      const [tasks, messages] = await Promise.all([
        resolve(issues, statuses),
        client.findAll<ChatMessageDoc & { attachedTo: string }>(
          CHAT_MESSAGE,
          { attachedTo: { $in: issues.map((issue) => issue._id) } },
          { projection: { attachedTo: 1, message: 1, createdOn: 1 } },
        ),
      ])
      const latest = latestMessages(messages)
      const idOf = new Map(issues.map((issue) => [issue.identifier, issue._id]))
      return tasks.map((task) => {
        const markup = latest.get(idOf.get(task.id) ?? '')
        return { ...task, lastComment: markup === undefined ? null : messageText(markup) }
      })
    },
    async vocabulary(project) {
      const space = await spaceOf(project)
      const [statuses, allowed, tags, milestones, components] = await Promise.all([
        findStatuses(),
        projectStatuses(space._id),
        client.findAll<{ title: string; description?: string }>(TAG_ELEMENT, { targetClass: tracker.class.Issue }, { projection: { title: 1, description: 1 } }),
        client.findAll<HulyMilestoneDoc>(tracker.class.Milestone, { space: space._id, status: { $nin: CLOSED_MILESTONES } }, { projection: MILESTONE_FIELDS }),
        client.findAll<{ label: string }>(tracker.class.Component, { space: space._id }, { projection: { label: 1 } }),
      ])
      return {
        ...vocabularyOf(statuses, allowed, tags),
        milestones: milestones.map((milestone) => milestone.label),
        components: components.map((component) => component.label),
      }
    },
    editor: hulyEditor({
      client: Object.assign(Object.create(client) as PlatformClient, { fetchMarkup, updateMarkup: collabUpdater(client, { markdownToMarkup, jsonToMarkup }) }),
      markdown: { markdownToMarkup, markupToMarkdown },
      newId: generateId,
      findIssue,
      spaceOf,
      statusesOf: async (space) => {
        const [statuses, allowed] = await Promise.all([findStatuses(), projectStatuses(space)])
        return { statuses, allowed }
      },
      issuesOf: async (space) => {
        const [issues, statuses] = await Promise.all([findIssues({ space }), findStatuses()])
        return resolve(issues, statuses)
      },
      addIssue,
      comment: (identifier, body, files) => comment(identifier, body, files),
      attach: (issue, files) => attachFiles(issue.space, issue._id, tracker.class.Issue, files),
    }),
    async importSource(project) {
      const [space, account] = await Promise.all([spaceOf(project), client.getAccount()])
      return hulyImport({ client, markup: { markupToJSON, markupToMarkdown }, space, ownSocialId: account.primarySocialId, readFile })
    },
    close: () => client.close(),
  }
}
