// A hub in Docker that is stopped, started by a press on its line (docs/desktop/search.md, "A stopped hub").
import { failureOfStart, PAGE_MS } from './docker.js'
import { tidyOutput, type Told } from './run.js'

/** `page` — the container runs, and its page says nothing yet. */
export type HubStartFailure = { why: 'docker' | 'port' | 'page' } | { why: 'start'; told: string }

export interface HubStartDeps {
  run(args: string[], limitMs?: number): Promise<Told>
  /** Whether Even Keel answers there, waiting up to `ms`. */
  answers(url: string, ms: number): Promise<boolean>
}

/** Compose waits for what a service depends on. */
const START_MS = 120_000

/**
 * The whole Compose project, so its machines come with the hub: by the labels of its containers, without its files, and a
 * container that was only created as well. One that runs already is left as it is, so a second press only waits for the page.
 */
export async function startHub({ run, answers }: HubStartDeps, { name, project }: { name: string; project: string }, address: string): Promise<HubStartFailure | null> {
  const ran = await run(project === '' ? ['start', name] : ['compose', '-p', project, 'start'], START_MS)
  if (ran.code !== 0) {
    const why = failureOfStart(ran)
    return why === 'start' ? { why, told: tidyOutput(ran.output).split('\n').at(-1) ?? '' } : { why }
  }
  return (await answers(address, PAGE_MS)) ? null : { why: 'page' }
}
