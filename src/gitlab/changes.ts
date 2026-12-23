import type { ImportChange } from '../tracker/import.js'
import { gitlabPriority, gitlabStatus, type GitlabLabelEvent, type GitlabNote } from './model.js'

interface GitlabEvent {
  id: number
  user: { username: string } | null
  created_at: string
}

/** `resource_state_events`: the closings and reopenings. */
export interface GitlabStateEvent extends GitlabEvent {
  state: string
}

/** `resource_milestone_events`: one milestone put over another is one `add`, with no word of the former. */
export interface GitlabMilestoneEvent extends GitlabEvent {
  action: 'add' | 'remove'
  /** `null` — deleted since. */
  milestone: { title: string } | null
}

export type GitlabLabelChange = GitlabLabelEvent & GitlabEvent

export interface GitlabLog {
  states: readonly GitlabStateEvent[]
  labels: readonly GitlabLabelChange[]
  milestones: readonly GitlabMilestoneEvent[]
  /** The system notes: GitLab keeps the title, the estimate, the parent and the links nowhere else. */
  notes: readonly GitlabNote[]
}

export type GitlabChange = Omit<ImportChange, 'author'> & { author: string | undefined }

type LinkField = 'blocks' | 'blockedBy' | 'relates'

/** A label that only carries the priority: the priority takes it, the labels do not. */
export const isPriority = (label: string): boolean => gitlabPriority([label]) !== 'none'

// GitLab 18 and later write the title as HTML, earlier ones as Markdown with the difference in `{-…-}` and `{+…+}`.
const TITLE_HTML = /^<p>changed title from <code class="idiff">(.*)<\/code> to <code class="idiff">(.*)<\/code><\/p>$/s
const TITLE_MARKDOWN = /^changed title from \*\*(.*)\*\* to \*\*(.*)\*\*$/s
const ESTIMATE = /^(?:added time estimate of|changed time estimate to) (.+?)(?: from (.+))?$/
const ESTIMATE_OFF = /^removed time estimate(?: of (.+))?$/
// The type of the parent (`issue`, `epic`, `key result`) is `item` since GitLab 19.
const PARENT = /^added (\S*[#&]\d+) as parent [a-z ]+$/i
const PARENT_OFF = /^removed parent [a-z ]+ (\S*[#&]\d+)$/i
const LINK = /^marked(?: this [a-z ]+)? as (related to|blocking|blocked by) (.+)$/i
const LINK_OFF = /^removed the relation with (\S*[#&]\d+)$/
const REFERENCE = /[^\s,]*[#&]\d+/g
const LINK_FIELDS: Readonly<Record<string, LinkField>> = { 'related to': 'relates', blocking: 'blocks', 'blocked by': 'blockedBy' }

const ENTITIES: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' }
const fromHtml = (title: string) => title.replace(/<\/?span[^>]*>/g, '').replace(/&(?:lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity]!)
const fromMarkdown = (title: string) => title.replace(/\{([-+])(.*?)\1\}/gs, '$2')

/** The minutes of each unit: GitLab counts 8 hours a day, 5 days a week and 20 a month. */
const UNITS: Readonly<Record<string, number>> = { mo: 9600, w: 2400, d: 480, h: 60, m: 1, s: 1 / 60 }

/** GitLab's time (`1w 2d 3h`) in whole minutes, as text; `undefined` — not one. */
function minutesIn(time: string): string | undefined {
  if (!/^(?:\d+(?:mo|[wdhms])\s*)+$/.test(time)) return undefined
  const minutes = [...time.matchAll(/(\d+)(mo|[wdhms])/g)].reduce((sum, [, count, unit]) => sum + Number(count) * UNITS[unit!]!, 0)
  return String(Math.round(minutes))
}

/**
 * An issue's resource events and system notes as one change log, oldest first. The status, the labels, the priority and
 * the milestone are replayed from an open issue with none: GitLab records those set at creation as events too. A label
 * deleted since comes with no name and gives no change. `idOf` — a reference of a note (`#5`, `app#5`, `group&5`) as the
 * task's id.
 */
export function gitlabChanges(log: GitlabLog, idOf: (reference: string) => string): GitlabChange[] {
  const out: GitlabChange[] = []
  const labels = new Set<string>()
  const links = new Map<string, LinkField>()
  let status = gitlabStatus('opened').name
  let milestone: string | null = null
  let estimate: string | null = null
  let parent: string | null = null
  const priority = () => {
    const level = gitlabPriority([...labels])
    return level === 'none' ? null : level
  }

  type Push = (field: GitlabChange['field'], from: string | null, to: string | null) => void
  const steps: { at: number; author: string | undefined; run: (push: Push) => void }[] = []
  const add = <E extends GitlabEvent>(events: readonly E[], run: (event: E, push: Push) => void) => {
    for (const event of [...events].sort((a, b) => a.id - b.id)) steps.push({ at: Date.parse(event.created_at), author: event.user?.username, run: (push) => run(event, push) })
  }

  add(log.states, (event, push) => {
    const to = gitlabStatus(event.state === 'closed' ? 'closed' : 'opened').name
    push('status', status, to)
    status = to
  })
  add(log.labels, ({ action, label }, push) => {
    const added = action === 'add'
    if (label === null || added === labels.has(label.name)) return
    const before = priority()
    if (added) labels.add(label.name)
    else labels.delete(label.name)
    if (isPriority(label.name)) push('priority', before, priority())
    else push('label', added ? null : label.name, added ? label.name : null)
  })
  add(log.milestones, (event, push) => {
    const to = event.action === 'add' ? event.milestone?.title ?? null : null
    push('milestone', milestone, to)
    milestone = to
  })

  const noted = (body: string, push: Push): void => {
    const html = TITLE_HTML.exec(body)
    const title = html ?? TITLE_MARKDOWN.exec(body)
    if (title !== null) {
      const plain = html === null ? fromMarkdown : fromHtml
      push('title', plain(title[1]!), plain(title[2]!))
      return
    }
    const estimated = ESTIMATE.exec(body)
    const unestimated = ESTIMATE_OFF.exec(body)
    if (estimated !== null || unestimated !== null) {
      const to = estimated === null ? null : minutesIn(estimated[1]!)
      const former = estimated?.[2] ?? unestimated?.[1]
      if (to === undefined) return
      push('estimate', (former === undefined ? undefined : minutesIn(former)) ?? estimate, to)
      estimate = to
      return
    }
    const under = PARENT.exec(body)
    const above = PARENT_OFF.exec(body)
    if (under !== null || above !== null) {
      const to = under === null ? null : idOf(under[1]!)
      push('parent', above === null ? parent : idOf(above[1]!), to)
      parent = to
      return
    }
    const linked = LINK.exec(body)
    if (linked !== null) {
      const field = LINK_FIELDS[linked[1]!.toLowerCase()]!
      for (const [reference] of linked[2]!.matchAll(REFERENCE)) {
        const id = idOf(reference)
        links.set(id, field)
        push(field, null, id)
      }
      return
    }
    // A taken off link's note does not say its kind.
    const unlinked = LINK_OFF.exec(body)
    const id = unlinked === null ? undefined : idOf(unlinked[1]!)
    const field = id === undefined ? undefined : links.get(id)
    if (id === undefined || field === undefined) return
    links.delete(id)
    push(field, id, null)
  }
  add(log.notes.filter((note) => note.system).map((note) => ({ ...note, user: note.author })), (note, push) => noted(note.body.trim(), push))

  // Ids run apart in each list, so events of one moment stay list by list: the sort is stable.
  for (const step of steps.sort((a, b) => a.at - b.at)) {
    step.run((field, from, to) => {
      if (from !== to) out.push({ at: step.at, author: step.author, field, from, to })
    })
  }
  return out
}
