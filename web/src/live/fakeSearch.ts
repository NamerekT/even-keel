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

/** The descriptions of the old tasks the search by descriptions finds (BTN-2096); `null` — the tracker gives no text. */
const DESCRIBED: Readonly<Record<number, string | null>> = {
  12: 'The first server answered the page with the whole state; the session list came later.',
  44: null,
  58: 'Shows each tracker, its last read and the error of a session that could not start.',
}

/**
 * `dev:fake`'s answer to the search bar's tracker search (BTN-2085): the old closed tasks of each project whose title
 * holds the text or whose number it is, after `?searchDelay=<ms>` (300 by default). `?searchLimit` — the tracker refuses
 * for its rate limit; a task `<KEY>-27` was copied into another tracker as `<KEY>GH-127`. A number the page holds (ABC-12) is left out, as the service does.
 *
 * With `descriptions` (BTN-2096) a few old tasks match by their descriptions whatever the text, one of them without a
 * piece, and the page's first task comes back with a piece too; `?searchTitleOnly` — a feed says it searched titles only.
 * With `among` (BTN-2348, the backlog's search) two of those tasks match by their descriptions, one without a piece.
 */
export async function fakeSearch(state: EvenKeelState, body: Record<string, unknown>, params: URLSearchParams): Promise<TaskSearch> {
  await new Promise((resolve) => setTimeout(resolve, Number(params.get('searchDelay') ?? 300)))
  if (params.has('searchLimit')) return { tasks: [], notices: [{ code: 'search.rateLimited', params: { tracker: 'GitHub', minutes: 1 } }] }
  const typed = String(body.text ?? '').trim()
  const text = typed.toLowerCase().replace(/^#/, '')
  const descriptions = body.descriptions === true
  const projects = typeof body.project === 'string' ? [body.project] : state.projects
  const held = new Set(state.tasks.map((task) => task.id))
  // The typed text goes in after the word that ends past the 30th character, so the piece reads as words.
  const snippetOf = (description: string | null) => {
    if (description === null) return null
    const at = description.indexOf(' ', 30)
    return at < 0 ? `${description} ${typed}` : `${description.slice(0, at)} ${typed}${description.slice(at)}`
  }
  const pageTask = state.tasks.find((task) => projects.includes(task.project))
  const notices: TaskSearch['notices'] = descriptions && params.has('searchTitleOnly') ? [{ code: 'search.titleOnly', params: { tracker: 'Linear', feed: 'ABC/LIN' } }] : []
  const { among } = body
  if (Array.isArray(among)) {
    // The second and the fourth: apart from each other, so the list shows where the sort puts them.
    const tasks = [among[1], among[3]].flatMap((id, index): FoundTask[] => {
      const task = state.tasks.find((each) => each.id === id)
      if (!descriptions || task === undefined) return []
      return [{ project: task.project, id: task.id, title: task.title, status: task.status, milestone: null, snippet: index === 0 ? snippetOf(DESCRIBED[58]!) : null }]
    })
    return { notices, tasks }
  }
  return {
    notices,
    tasks: [
      ...(descriptions && pageTask !== undefined && !pageTask.title.toLowerCase().includes(text)
        ? [{ project: pageTask.project, id: pageTask.id, title: pageTask.title, status: pageTask.status, milestone: null, snippet: snippetOf(DESCRIBED[58]!) }]
        : []),
      ...projects.flatMap((project) => {
        const key = state.projectKeys[project] ?? project
        return OLD.flatMap(([number, title]): FoundTask[] => {
          const id = `${key}-${number}`
          const named = text === String(number) || text === id.toLowerCase()
          const described = descriptions && number in DESCRIBED && !held.has(id)
          if (held.has(id) || (!named && !title.toLowerCase().includes(text) && !described)) return []
          const found: FoundTask = { project, id, title, status: { name: 'Done', category: 'Won' }, milestone: null, ...(number === 27 && { moved: { key: `${key}GH-127`, url: null } }) }
          return [named || title.toLowerCase().includes(text) || !described ? found : { ...found, snippet: snippetOf(DESCRIBED[number]!) }]
        })
      }),
    ],
  }
}
