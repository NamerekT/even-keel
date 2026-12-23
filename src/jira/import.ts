import type { ImportAuthor, ImportChange, ImportComment, ImportFile, ImportGone, ImportImage, ImportLink, ImportMilestone, ImportSource, ImportTask } from '../tracker/import.js'
import { parseTaskId } from '../tracker/model.js'
import { adfToMarkdown, type AdfNode } from './adf.js'
import { earliestVersion, isBlocks, jiraEstimate, jiraPriority, jiraStatus, type JiraAttachment, type JiraAuthor, type JiraComment, type JiraHistory, type JiraIssue, type JiraLink, type JiraVersion } from './model.js'
import { jiraTransient } from './transient.js'

/** A type of issue link: `inward` and `outward` are the words of its two ends, "is blocked by" and "blocks". */
export interface JiraLinkType {
  name: string
  inward?: string
  outward?: string
}

export interface JiraImportDeps {
  /** The site's web address, the gateway's never: attachments stand in the texts by it. */
  site: string
  /** The project's key. */
  key: string
  /** The account of the token: what it wrote is the agent's. */
  viewer: string
  /** The project's lead; `null` — it has none. */
  user: string | null
  timeReports: boolean
  linkTypes: readonly JiraLinkType[]
  /** Every issue of the project, closed ones too, with `IMPORT_FIELDS` and the statuses' original names. */
  issues(): Promise<JiraIssue[]>
  /** The site's priorities by name, highest first. */
  priorities(): Promise<string[]>
  versions(): Promise<JiraVersion[]>
  /** An issue's comments by its key. */
  comments(id: string): Promise<JiraComment[]>
  /** An issue's change log by its key. */
  history(id: string): Promise<JiraHistory[]>
  /** An attachment's bytes and type; on the contract of `ImportFile.read`. */
  download(attachment: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone>
}

interface Project {
  tasks: ImportTask[]
  issues: Map<string, JiraIssue>
  /** Keys of the project's issues by their ids. */
  keys: Map<string, string>
  priorities: string[]
  versions: Map<string, JiraVersion>
}

/**
 * The import's read of a Jira project (BTN-1409): every issue, closed ones too, with its fix versions, links,
 * attachments, comments and change log. Issues, priorities and versions are read once, on the first call; comments and
 * the change log an issue at a time. All of an issue's files, its comments' too, are attachments of the issue itself.
 */
export function jiraImport(deps: JiraImportDeps): ImportSource {
  let loading: Promise<Project> | null = null
  const project = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    }))

  const author = (user: JiraAuthor | null | undefined): ImportAuthor | null =>
    user == null ? null : { kind: user.accountId === deps.viewer ? 'agent' : user.accountId !== undefined && user.accountId === deps.user ? 'user' : 'person', name: user.displayName ?? null }

  async function load(): Promise<Project> {
    const [read, priorities, versions] = await Promise.all([deps.issues(), deps.priorities(), deps.versions()])
    // An issue filed while the pages are read may come twice.
    const issues = new Map(read.map((issue) => [issue.id, issue]))
    const refs = new Map([...issues.values()].map((issue) => [issue.key, issue.id]))
    const link = (key: string): ImportLink => ({ ref: refs.get(key) ?? key, id: key, foreign: !refs.has(key) })
    const links = (issue: JiraIssue, pick: (each: JiraLink) => string | undefined): ImportLink[] =>
      [...new Set((issue.fields.issuelinks ?? []).map(pick))].filter((key) => key !== undefined && key !== issue.key).map((key) => link(key!))
    const tasks = [...issues.values()].map((issue): ImportTask => {
      const { fields } = issue
      const status = jiraStatus(fields.status)
      const { text, images } = textOf(fields.description, fields.attachment)
      return {
        ref: issue.id,
        number: parseTaskId(issue.key)!.number,
        id: issue.key,
        title: fields.summary,
        description: text,
        images,
        status,
        priority: jiraPriority(fields.priority, priorities),
        milestone: earliestVersion(fields.fixVersions)?.name ?? null,
        component: fields.components?.[0]?.name ?? null,
        labels: fields.labels ?? [],
        estimate: jiraEstimate(fields),
        parent: fields.parent == null ? null : link(fields.parent.key),
        blocks: links(issue, (each) => (isBlocks(each) ? each.outwardIssue?.key : undefined)),
        blockedBy: links(issue, (each) => (isBlocks(each) ? each.inwardIssue?.key : undefined)),
        // The built-in tracker has one kind of relation: a duplicate, a clone or a type of the site's own comes as it.
        related: links(issue, (each) => (isBlocks(each) ? undefined : (each.inwardIssue ?? each.outwardIssue)?.key)),
        createdAt: Date.parse(fields.created ?? ''),
        createdBy: author(fields.creator),
        // A workflow may close without a resolution: then the time the issue came into the Done category.
        closedAt: status.category === 'Won' ? time(fields.resolutiondate ?? fields.statuscategorychangedate) : null,
        // Whether an edited or deleted comment moves `updated` was never seen: the last pass reads every task.
        modifiedAt: null,
      }
    })
    return {
      tasks: tasks.sort((a, b) => a.number - b.number),
      issues,
      keys: new Map([...issues.values()].map((issue) => [issue.id, issue.key])),
      priorities,
      versions: new Map(versions.map((version) => [version.id, version])),
    }
  }

  /** The text with its media at the site's own addresses of the attachments, matched by file name as on the card. */
  function textOf(node: AdfNode | null | undefined, attachments: readonly JiraAttachment[] = []): { text: string; images: ImportImage[] } {
    const images = new Map<string, ImportImage>()
    const text = adfToMarkdown(node, ({ alt }) => {
      const found = attachments.find((each) => each.filename === alt)
      if (found === undefined) return null
      const url = `${deps.site}/secure/attachment/${found.id}/${urlName(found.filename)}`
      images.set(url, { ref: url, file: String(found.id) })
      return { url, image: (found.mimeType ?? '').startsWith('image/') }
    })
    return { text, images: [...images.values()] }
  }

  async function issueOf(ref: string): Promise<{ issue: JiraIssue; read: Project }> {
    const read = await project()
    const issue = read.issues.get(ref)
    if (issue === undefined) throw new Error(`jira: issue ${ref} is not one of project ${deps.key}`)
    return { issue, read }
  }

  return {
    tasks: async () => (await project()).tasks,

    // A version keeps the date of its release, planned or real, and no time it was marked released.
    milestoneGaps: ['closedAt'],
    async milestones() {
      const out = new Map<string, ImportMilestone>()
      for (const version of await deps.versions()) {
        const name = version.name.toLocaleLowerCase()
        if (out.has(name)) continue
        out.set(name, {
          name: version.name,
          date: time(version.releaseDate),
          status: version.released === true ? 'completed' : version.archived === true ? 'canceled' : 'planned',
          description: version.description ?? '',
          closedAt: null,
        })
      }
      return [...out.values()]
    },

    // Jira's API says nothing of which comment a reply answers: every one is a comment of the task itself.
    async comments(ref) {
      const { issue } = await issueOf(ref)
      return (await deps.comments(issue.key))
        .map((comment): ImportComment => {
          const { text, images } = textOf(comment.body, issue.fields.attachment)
          return { ref: comment.id, author: author(comment.author), at: Date.parse(comment.created), body: text, images, files: images.map((image) => image.file), replyTo: null }
        })
        .sort((a, b) => a.at - b.at)
    },

    async files(ref) {
      const { issue } = await issueOf(ref)
      return (issue.fields.attachment ?? []).map((attachment) => {
        const file: ImportFile = {
          key: String(attachment.id),
          name: attachment.filename,
          type: attachment.mimeType ?? '',
          size: attachment.size ?? null,
          async read() {
            const got = await deps.download(String(attachment.id))
            if ('gone' in got) return got
            if (file.type === '') file.type = got.type
            file.size = got.bytes.byteLength
            return got.bytes
          },
        }
        return file
      })
    },

    async changes(ref) {
      const { issue, read } = await issueOf(ref)
      return changesOf(await deps.history(issue.key), issue, read, waysOf(deps.linkTypes)).map((change) => ({ ...change, author: author(change.author) }))
    },

    timeReports: deps.timeReports,
    transient: jiraTransient,
  }
}

const time = (at: string | null | undefined): number | null => (at ? Date.parse(at) : null)

/** A file name inside an address of a Markdown link. */
const urlName = (name: string) => encodeURIComponent(name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

type Field = 'title' | 'status' | 'priority' | 'milestone' | 'component' | 'labels' | 'estimate' | 'parent' | 'link'

/** The change log's fields by `fieldId` or, where an item has none, by `field`. */
const FIELDS: Readonly<Record<string, Field>> = {
  summary: 'title', status: 'status', priority: 'priority', labels: 'labels', timeoriginalestimate: 'estimate',
  fixVersions: 'milestone', 'Fix Version': 'milestone', components: 'component', Component: 'component', issuelinks: 'link', Link: 'link',
  IssueParentAssociation: 'parent', Parent: 'parent', 'Parent Issue': 'parent', 'Epic Link': 'parent', 'Parent Link': 'parent',
}

type Item = JiraHistory['items'][number]

/** An item's own text: `toString` missing from an item would else be the one every object inherits. */
function textIn(item: Item, name: string): string | null {
  const value = Object.hasOwn(item, name) ? item[name] : null
  return typeof value === 'string' && value !== '' ? value : null
}

function fieldOf(item: Item): Field | undefined {
  const known = (name: string | null) => (name !== null && Object.hasOwn(FIELDS, name) ? FIELDS[name] : undefined)
  const named = known(textIn(item, 'field'))
  // A custom field may bear a system field's name; only the old names of the parent are custom themselves.
  if (textIn(item, 'fieldtype') === 'custom') return named === 'parent' ? named : undefined
  return known(textIn(item, 'fieldId')) ?? named
}

type Way = 'blocks' | 'blockedBy' | 'relates'

/** What the words of a link's end say of the issue whose log has them; the longest words first. */
function waysOf(types: readonly JiraLinkType[]): { words: string; way: Way }[] {
  return types
    .flatMap((type): { words: string | undefined; way: Way }[] => {
      const blocks = isBlocks({ type })
      return [{ words: type.outward, way: blocks ? 'blocks' : 'relates' }, { words: type.inward, way: blocks ? 'blockedBy' : 'relates' }]
    })
    .filter((each): each is { words: string; way: Way } => each.words !== undefined && each.words !== '')
    .sort((a, b) => b.words.length - a.words.length)
}

type Change = Omit<ImportChange, 'author'> & { author: JiraAuthor | null | undefined }
type Named = { id: string; name: string }

/**
 * The change log, oldest first. An issue is in several versions and components while a task takes one, so their sets are
 * taken back from the issue's present ones to its first and replayed, each entry giving the change of the one the task
 * would have shown. A link's item says its kind only in words ("This issue blocks ABC-2"), known by those of the site's
 * link types; an item of a type deleted or renamed since gives no change.
 */
function changesOf(history: readonly JiraHistory[], issue: JiraIssue, read: Project, ways: readonly { words: string; way: Way }[]): Change[] {
  const entries = [...history].sort((a, b) => Date.parse(a.created) - Date.parse(b.created) || Number(a.id) - Number(b.id))
  const versions = members(entries, 'milestone', issue.fields.fixVersions ?? [], (set) =>
    earliestVersion(set.map((each) => read.versions.get(each.id) ?? { id: each.id, name: each.name }))?.name ?? null)
  const present = (issue.fields.components ?? []).map((each) => each.id)
  const place = (id: string) => (present.includes(id) ? present.indexOf(id) : present.length)
  const components = members(entries, 'component', issue.fields.components ?? [], (set) =>
    [...set].sort((a, b) => place(a.id) - place(b.id) || a.name.localeCompare(b.name))[0]?.name ?? null)
  const keyOf = (id: string | null, text: string | null): string | null =>
    [text, id].find((each) => each !== null && parseTaskId(each) !== null) ?? (id === null ? null : (read.keys.get(id) ?? null))
  const levelOf = (name: string | null): string | null => {
    const level = jiraPriority(name === null ? null : { name }, read.priorities)
    return level === 'none' ? null : level
  }
  const minutesOf = (seconds: string | null) => (Number(seconds) > 0 ? String(Math.round(Number(seconds) / 60)) : null)
  const words = (text: string | null) => (text ?? '').split(/\s+/).filter((each) => each !== '')

  const out: Change[] = []
  let parent: string | null = null
  for (const entry of entries) {
    const push = (field: Change['field'], from: string | null, to: string | null) => {
      if (from !== to) out.push({ at: Date.parse(entry.created), author: entry.author, field, from, to })
    }
    const parents: { from: string | null; to: string | null }[] = []
    for (const item of entry.items) {
      const [from, to, before, after] = [textIn(item, 'from'), textIn(item, 'to'), textIn(item, 'fromString'), textIn(item, 'toString')]
      switch (fieldOf(item)) {
        case 'title':
          push('title', before, after)
          break
        case 'status':
          push('status', before, after)
          break
        case 'priority':
          push('priority', levelOf(before), levelOf(after))
          break
        case 'estimate':
          push('estimate', minutesOf(from ?? before), minutesOf(to ?? after))
          break
        case 'labels': {
          const [had, has] = [words(before), words(after)]
          for (const label of had) if (!has.includes(label)) push('label', label, null)
          for (const label of has) if (!had.includes(label)) push('label', null, label)
          break
        }
        case 'link': {
          const text = after ?? before
          const other = keyOf(to ?? from, null) ?? words(text).at(-1) ?? null
          const way = text === null ? undefined : ways.find((each) => text.endsWith(` ${each.words} ${other}`))?.way
          if (way !== undefined && other !== null) push(way, after === null ? other : null, after === null ? null : other)
          break
        }
        case 'parent':
          parents.push({ from: keyOf(from, before), to: keyOf(to, after) })
          break
      }
    }
    // One move of the parent stands in the entry under its new name and its old ones, some with no former parent.
    if (parents.length > 0) {
      const to = parents.find((each) => each.to !== null)?.to ?? null
      push('parent', parents.find((each) => each.from !== null)?.from ?? parent, to)
      parent = to
    }
    push('milestone', ...versions.get(entry)!)
    push('component', ...components.get(entry)!)
  }
  return out
}

/** What each entry made of a set field: the one member `pick` takes before the entry and after it. */
function members(entries: readonly JiraHistory[], field: Field, now: readonly Named[], pick: (set: Named[]) => string | null): Map<JiraHistory, [string | null, string | null]> {
  const set = new Map(now.map(({ id, name }) => [id, { id, name }]))
  const move = (item: Item, off: 'from' | 'to', on: 'from' | 'to') => {
    const [gone, come] = [textIn(item, off), textIn(item, on)]
    if (gone !== null) set.delete(gone)
    if (come !== null) set.set(come, { id: come, name: textIn(item, `${on}String`) ?? come })
  }
  const itemsOf = (entry: JiraHistory) => entry.items.filter((item) => fieldOf(item) === field)
  for (const entry of [...entries].reverse()) for (const item of itemsOf(entry).reverse()) move(item, 'to', 'from')
  const out = new Map<JiraHistory, [string | null, string | null]>()
  for (const entry of entries) {
    const before = pick([...set.values()])
    for (const item of itemsOf(entry)) move(item, 'from', 'to')
    out.set(entry, [before, pick([...set.values()])])
  }
  return out
}
