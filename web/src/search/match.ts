/**
 * What the search bar finds and in which order (BTN-2084): a hit is one thing the bar can open, the query becomes its
 * needles, each hit gets a rank, and the hits go out grouped by kind.
 */

export type Kind = 'task' | 'chat' | 'setting' | 'project' | 'page' | 'machine'

/** How a pick opens its hit: a card over the page, a chat's window over its project's page, or a move to `href`. */
export type Opening = { kind: 'card'; task: string } | { kind: 'chat'; project: string; chat: string } | { kind: 'go' }

export interface Hit {
  /** Stable while the thing exists: "Recent" keeps it. */
  id: string
  kind: Kind
  /** The project it belongs to, the scope's chip keeps only these; `null` — none (a page, a machine). */
  project: string | null
  /** A task's or a project's key, shown in monospace and matched as a key. */
  key?: string
  /** Other keys it is found by as by its own and never shown: the old key of a task copied into another tracker (BTN-2085). */
  aliases?: string[]
  title: string
  /** Matched below anything in the title and never shown: a setting's help (BTN-2087). */
  hint?: string
  /** Matched by its key alone (a session of a task): its title is the task's, found by the task's own hit. */
  keyOnly?: boolean
  /**
   * A task a tracker found by its description (BTN-2096): the piece of it shown under the title; `null` — the tracker
   * gives no text, the row says "in description". It matches whatever the query, below the title: the tracker matched it.
   */
  snippet?: string | null
  /** Short facts at the end of the row, each a cell of its own (a status, a milestone, a model). */
  facts?: string[]
  /** A closed task or an archived chat: below the open ones, muted. */
  closed?: boolean
  /** Its own address, for Ctrl+click, Ctrl+Enter and a new tab. */
  href: string
  open: Opening
}

/** The groups of the result, in this order. */
export const GROUP_ORDER: readonly Kind[] = ['task', 'chat', 'setting', 'project', 'page', 'machine']

/** Letters typed in the Russian layout, back to the Latin keys they sit on: `фис-6` is `abc-6`. */
const LAYOUT: Readonly<Record<string, string>> = Object.fromEntries(
  [...'йцукенгшщзхъфывапролджэячсмитьбюё'].map((letter, index) => [letter, "qwertyuiop[]asdfghjkl;'zxcvbnm,.`"[index]!]),
)

export function latin(text: string): string {
  return [...text.toLowerCase()].map((letter) => LAYOUT[letter] ?? letter).join('')
}

/** The query as the bar matches it: lowered, in Latin too, and without a leading `#`; empty — no query. */
export function needlesOf(query: string): string[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  return [...new Set([needle, latin(needle)].flatMap((each) => [each, each.replace(/^#/, '')]).filter((each) => each !== ''))]
}

/**
 * Ranks of a match, higher first: the whole key, the key's start, the title's start, a piece of the key or the title, the
 * description a tracker matched, a piece of the help.
 */
export const RANK = { key: 4, keyStart: 3, titleStart: 2, piece: 1, description: 0.75, hint: 0.5 } as const

/** How well `hit` matches the needles; 0 — not at all. A bare number (`300`, `#300`) is the whole key of any prefix. */
export function rankOf(hit: Hit, needles: readonly string[]): number {
  const key = hit.key?.toLowerCase() ?? ''
  const title = hit.keyOnly === true ? '' : hit.title.toLowerCase()
  const hint = hit.hint?.toLowerCase() ?? ''
  let best = hit.snippet === undefined || needles.length === 0 ? 0 : RANK.description
  for (const alias of hit.aliases ?? []) if (needles.includes(alias.toLowerCase())) best = RANK.key
  for (const needle of needles) {
    const number = /^\d+$/.test(needle) ? needle : null
    if (key !== '' && (key === needle || (number !== null && key.endsWith(`-${number}`)))) best = Math.max(best, RANK.key)
    else if (key !== '' && key.startsWith(needle)) best = Math.max(best, RANK.keyStart)
    else if (title.startsWith(needle)) best = Math.max(best, RANK.titleStart)
    else if ((hit.keyOnly !== true && key.includes(needle)) || title.includes(needle)) best = Math.max(best, RANK.piece)
    else if (hint.includes(needle)) best = Math.max(best, RANK.hint)
  }
  return best
}

/**
 * The hits that match, best first: the rank, then open before closed, then the current project's before the others,
 * then the order they came in.
 */
export function ranked(hits: readonly Hit[], needles: readonly string[], current: string | null): Hit[] {
  return hits
    .map((hit, index) => ({ hit, index, rank: rankOf(hit, needles) }))
    .filter((each) => each.rank > 0)
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        Number(a.hit.closed === true) - Number(b.hit.closed === true) ||
        Number(current !== null && a.hit.project !== current) - Number(current !== null && b.hit.project !== current) ||
        a.index - b.index,
    )
    .map((each) => each.hit)
}

export interface Group {
  kind: Kind
  hits: Hit[]
  /** Hits left out of a long group: its "N more" switches to the kind's tab. */
  more: number
}

/** The hits grouped by kind in `GROUP_ORDER`; a group with a tab of its own shows at most `cap` of them. */
export function grouped(hits: readonly Hit[], cap: number, capped: (kind: Kind) => boolean): Group[] {
  return GROUP_ORDER.flatMap((kind) => {
    const all = hits.filter((hit) => hit.kind === kind)
    if (all.length === 0) return []
    const shown = capped(kind) ? all.slice(0, cap) : all
    return [{ kind, hits: shown, more: all.length - shown.length }]
  })
}

/** Where `text` holds one of the needles: the piece to mark, or `null`. */
export function markOf(text: string, needles: readonly string[]): { at: number; length: number } | null {
  const lower = text.toLowerCase()
  for (const needle of needles) {
    const at = lower.indexOf(needle)
    if (at >= 0) return { at, length: needle.length }
  }
  return null
}
