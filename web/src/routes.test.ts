import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ROUTES, type RouteEntry } from './routes.js'
import { pageSource, SOURCES } from './search/sources.js'

const routes: readonly RouteEntry[] = ROUTES

describe('every page says whether the search finds it (BTN-2090)', () => {
  it('draws its routes only from ROUTES, so a page cannot skip the decision', () => {
    const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')
    expect(app.match(/<Route\b/g), 'A <Route> written into App.tsx by hand: add the page to ROUTES (web/src/routes.ts) with its `search`').toHaveLength(1)
  })

  it('finds each page with a title, in the order of ROUTES', () => {
    const titled = routes.filter((route) => 'title' in route.search)
    expect(pageSource.hits({ state: {} as never, chats: new Map() }).map((hit) => hit.href)).toEqual(titled.map((route) => route.path))
  })

  it('leaves a page found by another source to a source of that kind', () => {
    for (const route of routes) if ('by' in route.search) expect(SOURCES.some((source) => source.kinds.includes((route.search as { by: never }).by)), route.id).toBe(true)
  })

  it('says why a page is never searched', () => {
    for (const route of routes) if ('never' in route.search) expect(route.search.never.trim(), route.id).not.toBe('')
  })

  it('has one route a path and an id', () => {
    expect(new Set(routes.map((route) => route.path)).size).toBe(routes.length)
    expect(new Set(routes.map((route) => route.id)).size).toBe(routes.length)
  })
})
