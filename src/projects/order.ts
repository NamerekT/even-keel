/**
 * The person's own order of the projects (BTN-2528, `docs/web/rail.md`), one for the rail, Home and the queue. Shared
 * with the page, which shows a drag at once.
 */

/** Every project in the saved order; the ones it lacks go to the end as the config has them, the ones gone drop out. */
export function orderProjects(saved: readonly string[], projects: readonly string[]): string[] {
  const known = new Set(projects)
  const kept = [...new Set(saved)].filter((project) => known.has(project))
  const placed = new Set(kept)
  return [...kept, ...projects.filter((project) => !placed.has(project))]
}

/** The whole order after a part of it was reordered: its projects take the places they held, in the new order. */
export function mergeOrder(full: readonly string[], part: readonly string[]): string[] {
  const named = new Set(part)
  let next = 0
  return full.map((project) => (named.has(project) ? part[next++]! : project))
}

/** The queue as the projects' order has it. */
export function byProjectOrder(queue: readonly string[], order: readonly string[]): string[] {
  const place = (project: string): number => {
    const at = order.indexOf(project)
    return at < 0 ? order.length : at
  }
  return [...queue].sort((a, b) => place(a) - place(b))
}
