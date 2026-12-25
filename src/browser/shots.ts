import type { Page } from 'playwright-core'

interface Shots {
  taking: number
  listeners: Set<(taking: boolean) => void>
}

const pages = new WeakMap<Page, Shots>()

function shotsOf(page: Page): Shots {
  let shots = pages.get(page)
  if (shots === undefined) pages.set(page, (shots = { taking: 0, listeners: new Set() }))
  return shots
}

/** Every picture of a page that may be watched is taken through here: it disturbs the page's screencast (`docs/browser/places.md`). */
export async function shoot<T>(page: Page, take: () => Promise<T>): Promise<T> {
  const shots = shotsOf(page)
  if (++shots.taking === 1) for (const each of [...shots.listeners]) each(true)
  try {
    return await take()
  } finally {
    if (--shots.taking === 0) for (const each of [...shots.listeners]) each(false)
  }
}

export const isShot = (page: Page): boolean => shotsOf(page).taking > 0

/** Told when the first of the pictures begins and when the last one is over. */
export function onShots(page: Page, listener: (taking: boolean) => void): () => void {
  const { listeners } = shotsOf(page)
  listeners.add(listener)
  return () => listeners.delete(listener)
}
