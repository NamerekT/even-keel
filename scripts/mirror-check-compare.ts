/** The differences between a page and its mirror for `scripts/mirror-check.ts`, each named once: by the element it starts from. */
import { GRID, type Facts, type Item } from './mirror-check-facts.js'

/** A place or a size as far off as this is the same, px. */
const NEAR = 4
/** So many points of the grid at least: one is a rounded corner or a line of text broken elsewhere. */
const POINTS = 2

export type Kind = 'lost' | 'extra' | 'size' | 'place' | 'text' | 'state' | 'untold' | 'scroll' | 'layer' | 'covered'

export interface Diff {
  kind: Kind
  id: number
  tag: string
  inside: string[]
  name: string
  /** What is there in the page and what in the mirror, in words. */
  page: string
  mirror: string
  box: { x: number; y: number; w: number; h: number }
  /** Of `covered`: what the mirror has on top. */
  other?: number
}

export interface Look {
  page: Facts
  mirror: Facts
}

const boxOf = ({ x, y, w, h }: Item) => ({ x, y, w, h })
const words = ({ x, y, w, h }: Item) => `at ${Math.round(x)},${Math.round(y)} ${Math.round(w)}×${Math.round(h)}`
const isOff = (one: number, other: number) => Math.abs(one - other) > NEAR
const isSized = (one: Item, other: Item) => isOff(one.w, other.w) || isOff(one.h, other.h)
const isMoved = (one: Item, other: Item) => isOff(one.x, other.x) || isOff(one.y, other.y)

export function compare({ items, layer, grid, untold, width }: Facts, mirror: Facts): Diff[] {
  const [here, there] = [new Map(items.map((each) => [each.id, each])), new Map(mirror.items.map((each) => [each.id, each]))]
  const known = (id: number) => here.get(id) ?? there.get(id)
  const found: Diff[] = []
  const named = new Set<number>()
  const add = (kind: Kind, item: Item, page: string, mirrored: string, more: Partial<Diff> = {}) => {
    named.add(item.id)
    found.push({ kind, id: item.id, tag: item.tag, inside: item.inside, name: item.name, page, mirror: mirrored, box: boxOf(item), ...more })
  }
  const isUnder = (item: Item | undefined, ids: ReadonlySet<number>, self = true): boolean => {
    for (let at = self ? item : known(item?.up ?? 0); at !== undefined; at = known(at.up)) if (ids.has(at.id)) return true
    return false
  }

  for (const [one, other, inPage] of [[layer, mirror.layer, true], [mirror.layer, layer, false]] as const) {
    for (const { id, kind } of one) {
      if (other.some((each) => each.id === id && each.kind === kind)) continue
      if (named.has(id)) continue
      const item = known(id) ?? { id, up: 0, tag: kind, name: kind, inside: [], x: 0, y: 0, w: 0, h: 0, text: '', state: '', left: 0, top: 0, seen: true, moves: false }
      const [open, not] = [`open as ${kind}`, there.has(id) && here.has(id) ? 'in the flow of the page' : 'not open']
      add('layer', item, inPage ? open : not, inPage ? not : open)
    }
  }
  // Whatever is in a block scrolled elsewhere stands elsewhere, is out of view or comes into it.
  for (const item of items) {
    const other = there.get(item.id)
    if (other === undefined || (!isOff(item.left, other.left) && !isOff(item.top, other.top))) continue
    add('scroll', item, `scrolled to ${Math.round(item.left)},${Math.round(item.top)}`, `scrolled to ${Math.round(other.left)},${Math.round(other.top)}`)
  }
  const lost = new Set(items.filter(({ id }) => !there.has(id)).map(({ id }) => id))
  for (const item of items) if (item.seen && lost.has(item.id) && !isUnder(item, named) && !isUnder(item, lost, false)) add('lost', item, words(item), 'not seen')
  const extra = new Set(mirror.items.filter(({ id }) => !here.has(id)).map(({ id }) => id))
  for (const item of mirror.items) if (item.seen && extra.has(item.id) && !isUnder(item, named) && !isUnder(item, extra, false)) add('extra', item, 'not seen', words(item))

  const both = items.flatMap((item): Array<[Item, Item]> => (there.has(item.id) ? [[item, there.get(item.id)!]] : []))
  const sized = new Set(both.filter(([one, other]) => isSized(one, other)).map(([{ id }]) => id))
  const stretched = new Set<number>()
  // What is lost or too much out of view is only looked for, not told: it stretches what is around it all the same.
  // Whatever holds a lost, an extra or another element of a new size got its own from it.
  for (const id of [...sized, ...named, ...lost, ...extra]) for (let at = known(known(id)?.up ?? 0); at !== undefined; at = known(at.up)) stretched.add(at.id)
  const before = new Set(named)
  for (const [one, other] of both) if (sized.has(one.id) && !stretched.has(one.id) && !isUnder(one, before)) add('size', one, words(one), words(other))
  // The whole page is only as long as what is in it: that something else moved is the reason.
  if (found.every(({ tag, kind }) => kind === 'size' && tag === 'html')) {
    const moved = new Set(both.filter(([one, other]) => isMoved(one, other)).map(([{ id }]) => id))
    for (const [one, other] of both) if ((one.seen || other.seen) && moved.has(one.id) && !isUnder(one, moved, false)) {
      found.splice(0, found[0]?.kind === 'size' ? 1 : 0)
      add('place', one, words(one), words(other))
    }
  }
  for (const [one, other] of both) {
    if (!one.seen && !other.seen) continue
    if (one.text !== other.text) add('text', one, `"${one.text}"`, `"${other.text}"`)
    if (one.state !== other.state) add('state', one, one.state, other.state)
  }
  const strange = new Set(untold.map(({ up }) => up))
  for (const item of untold) add('untold', item, words(item), 'never told of')

  const covered = new Map<string, { points: number; first: number; one: number; other: number }>()
  grid.forEach((one, at) => {
    const other = mirror.grid[at]
    if (one === null || other === null || other === undefined || one === other || one < 0) return
    const key = `${one} ${other}`
    const kept = covered.get(key) ?? { points: 0, first: at, one, other }
    kept.points++
    covered.set(key, kept)
  })
  // A moved or a resized element covers others: that is told already.
  if (!found.some(({ kind }) => kind === 'size' || kind === 'place')) {
    const across = Math.max(1, Math.ceil((width - GRID / 2) / GRID))
    for (const { points, first, one, other } of covered.values()) {
      const [item, over] = [known(one), known(other)]
      if (points < POINTS || item === undefined || isUnder(item, named) || isUnder(over, named) || strange.has(one)) continue
      const [x, y] = [GRID / 2 + (first % across) * GRID, GRID / 2 + Math.floor(first / across) * GRID]
      add('covered', item, `${item.name} on top at ${points} points`, `${over?.name ?? 'nothing'} on top`, { other, box: { x, y, w: GRID, h: GRID } })
    }
  }
  return found
}

/**
 * The grid alone, as shares of its points: `other` — another element is on top in the mirror, `hidden` — the page's element
 * is on top at some points there and at none in the mirror, so what only moved by a line does not count.
 */
export function gridOf({ page, mirror }: Look): { other: number; hidden: number } {
  const pairs = page.grid.flatMap((one, at) => (one === null || (mirror.grid[at] ?? null) === null ? [] : [[one, mirror.grid[at]!] as const]))
  const points = new Map<number, number>()
  for (const [one] of pairs) points.set(one, (points.get(one) ?? 0) + 1)
  const there = new Set(mirror.grid)
  const share = (some: typeof pairs) => some.length / Math.max(1, pairs.length)
  return { other: share(pairs.filter(([one, two]) => one !== two)), hidden: share(pairs.filter(([one]) => points.get(one)! >= POINTS && !there.has(one))) }
}

/** The same difference at another moment. */
export const keyOf = ({ kind, id, other, name }: Diff) => `${kind} ${id > 0 ? id : name} ${other ?? ''}`

/** The differences of the second look that were in the first too, about elements that stood still on both sides. */
export function lasting(first: Look, second: Look): Diff[] {
  const before = new Set(compare(first.page, first.mirror).map(keyOf))
  const moving = new Set<number>()
  for (const [one, other] of [[first.page, second.page], [first.mirror, second.mirror]] as const) {
    const was = new Map(one.items.map((each) => [each.id, each]))
    for (const item of other.items) {
      if (item.moves) moving.add(item.id)
      const old = was.get(item.id)
      if (old !== undefined && (Math.hypot(old.x - item.x, old.y - item.y) > 1 || Math.hypot(old.w - item.w, old.h - item.h) > 1)) moving.add(item.id)
    }
  }
  return compare(second.page, second.mirror).filter((each) => before.has(keyOf(each)) && !moving.has(each.id) && !(each.other !== undefined && moving.has(each.other)))
}

export interface Found {
  site: string
  step: string
  diff: Diff
  shot?: string
}

export interface Cause {
  kind: Kind
  /** The element's kind and what it stands in. */
  what: string
  mirror: string
  found: Found[]
}

/** The same thing found many times is one cause, the most common first. */
export function causes(all: readonly Found[]): Cause[] {
  const by = new Map<string, Cause>()
  for (const each of all) {
    const { kind, tag, inside, mirror } = each.diff
    const what = [tag, ...new Set(inside)].join(' in ')
    const how = kind === 'lost' || kind === 'layer' ? mirror.replace(/-?\d+,.*$/, 'another place') : ''
    const key = `${kind} ${what} ${how}`
    const cause = by.get(key) ?? { kind, what, mirror: how, found: [] }
    cause.found.push(each)
    by.set(key, cause)
  }
  return [...by.values()].sort((one, other) => other.found.length - one.found.length)
}
