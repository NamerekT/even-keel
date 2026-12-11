import type { EvenKeelState } from '../../../src/state.js'
import type { FoundTask, TaskSearch } from '../../../src/tracker/search.js'

/** Old closed tasks the fake tracker keeps beyond the page's state, by number. */
const OLD: readonly [number, string][] = [
  [12, 'Server skeleton draft'],
  [27, 'Login form: first version'],
  [31, 'Search in the old dashboard'],
  [44, 'Session log export'],
  [58, 'Server health page'],
]

/**
 * `dev:fake`'s answer to the search bar's tracker search (BTN-2085): the old closed tasks of each project whose title
 * holds the text or whose number it is, after `?searchDelay=<ms>` (300 by default). `?searchLimit` — the tracker refuses
 * for its rate limit; a task `<KEY>-27` was copied into another tracker as `<KEY>GH-127`. A number the page holds (ABC-12) is left out, as the service does.
 */
export async function fakeSearch(state: EvenKeelState, body: Record<string, unknown>, params: URLSearchParams): Promise<TaskSearch> {
  await new Promise((resolve) => setTimeout(resolve, Number(params.get('searchDelay') ?? 300)))
  if (params.has('searchLimit')) return { tasks: [], notices: [{ code: 'search.rateLimited', params: { tracker: 'GitHub', minutes: 1 } }] }
  const text = String(body.text ?? '').trim().toLowerCase().replace(/^#/, '')
  const projects = typeof body.project === 'string' ? [body.project] : state.projects
  const held = new Set(state.tasks.map((task) => task.id))
  return {
    notices: [],
    tasks: projects.flatMap((project) => {
      const key = state.projectKeys[project] ?? project
      return OLD.flatMap(([number, title]): FoundTask[] => {
        const id = `${key}-${number}`
        const named = text === String(number) || text === id.toLowerCase()
        if (held.has(id) || (!named && !title.toLowerCase().includes(text))) return []
        return [{ project, id, title, status: { name: 'Done', category: 'Won' }, milestone: null, ...(number === 27 && { moved: { key: `${key}GH-127`, url: null } }) }]
      })
    }),
  }
}
