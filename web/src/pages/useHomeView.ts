import { useState } from 'react'

export type HomeView = 'cards' | 'table'

export const HOME_VIEWS: readonly HomeView[] = ['cards', 'table']

const VIEW_KEY = 'even-keel.home.view'

const parseView = (text: string | null): HomeView | null => HOME_VIEWS.find((view) => view === text) ?? null

/** The view of an address's `?view=`, else of the stored choice, else the cards. */
export function viewOf(search: string, stored: string | null): HomeView {
  return parseView(new URLSearchParams(search).get('view')) ?? parseView(stored) ?? 'cards'
}

/** Cards or the table, remembered in the browser; `?view=` in the address wins, for a shot. */
export function useHomeView(): [HomeView, (view: HomeView) => void] {
  const [view, setView] = useState<HomeView>(() => viewOf(location.search, readStored()))
  const choose = (next: HomeView) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {}
  }
  return [view, choose]
}

function readStored(): string | null {
  try {
    return localStorage.getItem(VIEW_KEY)
  } catch {
    return null
  }
}
