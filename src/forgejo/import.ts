import { limitedMap } from '../gitlab/batch.js'
import { uploadType } from '../gitlab/uploads.js'
import type { Repo, RepoMap } from '../github/model.js'
import { withExtension } from '../tracker/file-names.js'
import type { ImportAuthor, ImportChange, ImportComment, ImportFile, ImportGone, ImportImage, ImportLink, ImportMilestone, ImportSource, ImportTask } from '../tracker/import.js'
import { TrackerNotFound } from '../tracker/source.js'
import { ForgejoHttpError, ForgejoScopeError } from './api.js'
import { forgejoPriority, forgejoStatus, idOf, labelNames, type ForgejoAsset, type ForgejoComment, type ForgejoIssue, type ForgejoMilestone, type ForgejoTimelineEvent } from './model.js'
import { forgejoTransient } from './transient.js'
import { uploadsIn, type ForgejoUpload } from './uploads.js'

export interface ForgejoImportDeps {
  /** The server's web address, a path prefix included. */
  web: string
  repo: Repo
  repos: RepoMap
  /** The login of the token's account: what it wrote is the agent's. */
  viewer: string
  /** The repository's owner when it is a person; `null` — an organization. */
  user: string | null
  timeReports: boolean
  /** Every issue of the repository, closed ones too, no pull requests. */
  issues(): Promise<ForgejoIssue[]>
  /** The other issues of one's dependencies; `null` — the repository has them off. */
  links(number: number, which: 'dependencies' | 'blocks'): Promise<ForgejoIssue[] | null>
  comments(number: number): Promise<ForgejoComment[]>
  /** The whole timeline; an event the server failed to put together is `null`. */
  timeline(repo: Repo, number: number): Promise<(ForgejoTimelineEvent | null)[]>
  milestones(): Promise<ForgejoMilestone[]>
  /** An attachment's bytes and type; on the contract of `ImportFile.read`. */
  download(uuid: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone>
}

/** A label that only carries the priority: the priority takes it, the labels do not. */
const isPriority = (label: string) => forgejoPriority([label]) !== 'none'

type Numbered = Pick<ForgejoIssue, 'number' | 'repository'>
type DependencyEvent = ForgejoTimelineEvent & { id: number; dependent_issue: Numbered }

/**
 * The import's read of a Forgejo repository (BTN-1411): every issue, closed ones too, its comments, its attachments and
 * the change log of its timeline. Forgejo keeps no estimate, component, parent, related issues or threads. The issues
 * and their dependencies are read once, on the first call; comments a task at a time, the last task's kept for its files.
 */
export function forgejoImport(deps: ForgejoImportDeps): ImportSource {
  const { repo, repos } = deps
  const slug = `${repo.owner}/${repo.name}`.toLowerCase()
  const slugOf = (issue: Numbered) => issue.repository.full_name.toLowerCase()
  const refOf = (issue: Numbered) => (slugOf(issue) === slug ? String(issue.number) : `${slugOf(issue)}#${issue.number}`)
  const author = (login: string | undefined): ImportAuthor | null =>
    login === undefined ? null : { kind: login === deps.viewer ? 'agent' : login === deps.user ? 'user' : 'person', name: login }
  const uploadsOf = (text: string) => uploadsIn(text, deps.web)

  let loading: Promise<{ tasks: ImportTask[]; assets: Map<string, readonly ForgejoAsset[]> }> | null = null
  const project = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    }))

  async function load() {
    // An issue opened while the pages are read moves the rest by one: a number may come twice.
    const issues = [...new Map((await deps.issues()).map((issue) => [issue.number, issue])).values()].sort((a, b) => a.number - b.number)
    let off = false
    const linksOf = async (number: number, which: 'dependencies' | 'blocks'): Promise<ImportLink[]> => {
      const others = off ? [] : await deps.links(number, which)
      if (others === null) off = true
      // An issue the token may not see comes with no number or repository. A pull request is no task here.
      return (others ?? [])
        .filter((other) => other.number > 0 && other.repository != null)
        .map((other) => ({ ref: refOf(other), id: idOf(repos, other), foreign: slugOf(other) !== slug || other.pull_request != null }))
    }
    const tasks = await limitedMap(issues, async (issue): Promise<ImportTask> => {
      const blockedBy = await linksOf(issue.number, 'dependencies')
      const blocks = await linksOf(issue.number, 'blocks')
      const labels = labelNames(issue)
      const description = issue.body ?? ''
      return {
        ref: String(issue.number),
        number: issue.number,
        id: idOf(repos, issue),
        title: issue.title,
        description,
        images: uploadsOf(description).map(imageOf),
        status: forgejoStatus(issue.state),
        priority: forgejoPriority(labels),
        milestone: issue.milestone?.title ?? null,
        component: null,
        labels: labels.filter((label) => !isPriority(label)),
        estimate: null,
        parent: null,
        blocks,
        blockedBy,
        related: [],
        createdAt: Date.parse(issue.created_at ?? ''),
        createdBy: issue.original_author ? { kind: 'person', name: issue.original_author } : author(issue.user?.login),
        closedAt: issue.state === 'closed' && issue.closed_at != null ? Date.parse(issue.closed_at) : null,
        // Whether an edited comment or its new file moves `updated_at` was never seen: the last pass reads every task.
        modifiedAt: null,
      }
    })
    return { tasks, assets: new Map(issues.map((issue) => [String(issue.number), issue.assets ?? []])) }
  }

  let thread: { ref: string; comments: Promise<ForgejoComment[]> } | null = null
  function commentsOf(ref: string): Promise<ForgejoComment[]> {
    if (thread?.ref === ref) return thread.comments
    const comments = deps.comments(Number(ref))
    thread = { ref, comments }
    comments.catch(() => {
      if (thread?.comments === comments) thread = null
    })
    return comments
  }

  // The dependency events of each issue read so far: a link's direction takes both of its issues.
  const dependencies = new Map<string, DependencyEvent[]>()
  async function timelineOf(of: Repo, number: number, ref: string): Promise<ForgejoTimelineEvent[]> {
    const events = (await deps.timeline(of, number)).filter((event) => event !== null)
    dependencies.set(ref, events.filter(isDependency))
    return events
  }

  /** The event Forgejo wrote on the other issue of the pair in the same moment; `null` — the token cannot read it. */
  async function twinOf(event: DependencyEvent, ref: string): Promise<DependencyEvent | null> {
    const other = event.dependent_issue
    const at = Date.parse(event.created_at)
    const twin = () =>
      (dependencies.get(refOf(other)) ?? [])
        .filter((each) => each.type === event.type && refOf(each.dependent_issue) === ref && Math.abs(Date.parse(each.created_at) - at) <= 1_000)
        .sort((a, b) => Math.abs(a.id - event.id) - Math.abs(b.id - event.id))[0] ?? null
    const known = twin()
    if (known !== null) return known
    try {
      const [owner, name] = other.repository.full_name.split('/') as [string, string]
      await timelineOf({ owner, name }, other.number, refOf(other))
    } catch (error) {
      if (!unreadable(error)) throw error
    }
    return twin()
  }

  /**
   * Which way each dependency event of the issue goes. Forgejo writes the same event on both issues and says of neither
   * that it waits, but an adding goes on the waiting one first, so the lower id is its. A removal goes first on the issue
   * it was made from, so it takes the way of the adding before it. An event with neither is left out.
   */
  async function directions(events: readonly DependencyEvent[], ref: string): Promise<Map<DependencyEvent, 'blocks' | 'blockedBy'>> {
    const out = new Map<DependencyEvent, 'blocks' | 'blockedBy'>()
    const last = new Map<string, 'blocks' | 'blockedBy'>()
    for (const event of events) {
      const other = refOf(event.dependent_issue)
      if (event.type === 'add_dependency') {
        const twin = await twinOf(event, ref)
        if (twin === null) last.delete(other)
        else last.set(other, event.id < twin.id ? 'blockedBy' : 'blocks')
      }
      const way = last.get(other)
      if (way !== undefined) out.set(event, way)
    }
    return out
  }

  return {
    tasks: async () => (await project()).tasks,

    // Forgejo keeps a milestone open or closed: a closed one is completed. Two may have one name: the first is taken.
    async milestones() {
      const out = new Map<string, ImportMilestone>()
      for (const each of await deps.milestones()) {
        const key = each.title.toLocaleLowerCase()
        if (out.has(key)) continue
        out.set(key, {
          name: each.title,
          date: each.due_on === null ? null : Date.parse(each.due_on),
          status: each.state === 'closed' ? 'completed' : 'planned',
          description: each.description ?? '',
          closedAt: each.state === 'closed' && each.closed_at != null ? Date.parse(each.closed_at) : null,
        })
      }
      return [...out.values()]
    },

    async comments(ref) {
      return [...(await commentsOf(ref))]
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id)
        .map((comment): ImportComment => {
          const uploads = uploadsOf(comment.body)
          return {
            ref: String(comment.id),
            author: author(comment.user?.login),
            at: Date.parse(comment.created_at),
            body: comment.body,
            images: uploads.map(imageOf),
            files: [...new Set([...(comment.assets ?? []).map((asset) => asset.uuid), ...uploads.map((upload) => upload.uuid)])],
            replyTo: null,
          }
        })
    },

    async files(ref) {
      const [{ tasks, assets }, comments] = await Promise.all([project(), commentsOf(ref)])
      const task = tasks.find((each) => each.ref === ref)
      if (task === undefined) throw new Error(`forgejo: issue ${ref} is not one of ${slug}`)
      const own = new Map([...(assets.get(ref) ?? []), ...comments.flatMap((comment) => comment.assets ?? [])].map((asset) => [asset.uuid, asset]))
      const files = new Map<string, ImportFile>()
      const add = (uuid: string, linked: string) => {
        if (files.has(uuid)) return
        // A text may show an attachment of another issue: only its link's name is known before the download.
        const asset = own.get(uuid)
        const name = asset?.name ?? (linked === '' ? uuid : linked)
        const file: ImportFile = {
          key: uuid,
          name,
          type: uploadType(name, ''),
          size: asset?.size ?? null,
          async read() {
            const got = await deps.download(uuid)
            if ('gone' in got) return got
            file.type = uploadType(name, got.type)
            if (asset === undefined) file.name = withExtension(name, got.type)
            file.size = got.bytes.byteLength
            return got.bytes
          },
        }
        files.set(uuid, file)
      }
      const addAll = (list: readonly ForgejoAsset[], text: string) => {
        for (const asset of list) add(asset.uuid, '')
        for (const upload of uploadsOf(text)) add(upload.uuid, upload.name)
      }
      addAll(assets.get(ref) ?? [], task.description)
      for (const comment of comments) addAll(comment.assets ?? [], comment.body)
      return [...files.values()]
    },

    async changes(ref) {
      const events = (await timelineOf(repo, Number(ref), ref)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id ?? 0) - (b.id ?? 0))
      const ways = await directions(events.filter(isDependency), ref)
      return changesOf(events, (event) => (isDependency(event) ? { way: ways.get(event), id: idOf(repos, event.dependent_issue) } : null))
        .map((change) => ({ ...change, author: author(change.author) }))
    },

    timeReports: deps.timeReports,
    transient: forgejoTransient,
  }
}

// Every link of an attachment stands at its own address: the import points it at the attachment.
const imageOf = (upload: ForgejoUpload): ImportImage => ({ ref: upload.link, file: upload.uuid })

/** A refusal that says the token may not read the issue, not that the server failed. */
const unreadable = (error: unknown) =>
  error instanceof TrackerNotFound || error instanceof ForgejoScopeError || (error instanceof ForgejoHttpError && error.status < 500)

const isDependency = (event: ForgejoTimelineEvent): event is DependencyEvent =>
  (event.type === 'add_dependency' || event.type === 'remove_dependency') && event.id !== undefined && event.dependent_issue?.repository != null

type Change = Omit<ImportChange, 'author'> & { author: string | undefined }

/**
 * The timeline's events as the change log, in their order. The status, labels and priority are replayed from an open
 * issue with none: Forgejo records the labels and the milestone set at creation as events too. A priority label is a
 * change of the priority, not of the labels. A label deleted since comes with no name and gives no change.
 */
function changesOf(events: readonly ForgejoTimelineEvent[], linkOf: (event: ForgejoTimelineEvent) => { way: 'blocks' | 'blockedBy' | undefined; id: string } | null): Change[] {
  let status = forgejoStatus('open').name
  const labels = new Set<string>()
  const priority = (): string | null => {
    const level = forgejoPriority([...labels])
    return level === 'none' ? null : level
  }
  const out: Change[] = []
  for (const event of events) {
    const push = (field: Change['field'], from: string | null, to: string | null) => {
      if (from !== to) out.push({ at: Date.parse(event.created_at), author: event.user?.login, field, from, to })
    }
    switch (event.type) {
      case 'close':
      case 'reopen': {
        const to = forgejoStatus(event.type === 'close' ? 'closed' : 'open').name
        push('status', status, to)
        status = to
        break
      }
      case 'change_title':
        push('title', event.old_title ?? null, event.new_title ?? null)
        break
      case 'milestone':
        push('milestone', event.old_milestone?.title ?? null, event.milestone?.title ?? null)
        break
      case 'label': {
        const name = event.label?.name
        const added = event.body === '1'
        if (name === undefined || added === labels.has(name)) break
        const before = priority()
        if (added) labels.add(name)
        else labels.delete(name)
        if (isPriority(name)) push('priority', before, priority())
        else push('label', added ? null : name, added ? name : null)
        break
      }
      case 'add_dependency':
      case 'remove_dependency': {
        const link = linkOf(event)
        if (link?.way === undefined) break
        const added = event.type === 'add_dependency'
        push(link.way, added ? null : link.id, added ? link.id : null)
        break
      }
    }
  }
  return out
}
