/**
 * What a mock of a screen stands on (`npm run mock`, docs/web/mocks.md): the switches of the bar, the page's styles and
 * theme, and the state of `dev:fake`. The mock's own file writes only the screen that changes.
 */
import { StrictMode, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { isLanguage } from '../../src/language.js'
import { setLanguage } from '../src/i18n/index.js'
import { LiveProvider } from '../src/live/context.js'
import { createFakeSource } from '../src/live/fake.js'
import { setThemeChoice, watchTheme } from '../src/theme.js'
import { watchWindows } from '../src/ui/windowStack.js'
import '../src/styles.css'
// Each page brings its own stylesheet: with the whole app here, a block lies in a mock as it does on the page.
import '../src/App.js'

/** Each switch of the bar with its positions: the usual one first, the worst one last. */
export type Switches = Record<string, readonly string[]>
export type Picks<S extends Switches> = { [K in keyof S]: S[K][number] }

/** How many rows each position of a "how many" switch means. */
export const COUNT = { none: 0, one: 1, usual: 5, many: 50 } as const
export const times = <T,>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index))

export interface MockOptions<S extends Switches> {
  /** The page's address with the parameters of `dev:fake`, as `npm run shot` takes it: `/p/ABC?chain=ask`. */
  at?: string | ((picks: Picks<S>) => string)
}

/**
 * Draws `screen` by the positions of the switches. The bar is outside the frame (`scripts/mock.shell.html`) and posts
 * them here. A switch named `lang` with `en` and `ru` turns the page's own language.
 */
export function mock<const S extends Switches>(switches: S, screen: (picks: Picks<S>) => ReactNode, { at = '/' }: MockOptions<S> = {}): void {
  const first = Object.fromEntries(Object.entries(switches).map(([name, values]) => [name, values[0]!])) as Picks<S>

  function Mock() {
    const [picks, setPicks] = useState(first)
    useEffect(() => {
      const hear = ({ data }: MessageEvent<{ picks?: Partial<Picks<S>>; theme?: 'dark' | 'light' } | null>) => {
        if (data?.theme !== undefined) setThemeChoice(data.theme)
        if (data?.picks !== undefined) setPicks((was) => ({ ...was, ...data.picks }))
      }
      addEventListener('message', hear)
      parent.postMessage({ switches }, '*')
      return () => removeEventListener('message', hear)
    }, [])

    const lang = isLanguage(picks.lang) ? picks.lang : 'en'
    setLanguage(lang)
    const address = typeof at === 'string' ? at : at(picks)
    const source = useMemo(() => createFakeSource(fakeSearch(address, lang)), [address, lang])
    return (
      <LiveProvider key={`${address} ${lang}`} source={source}>
        <MemoryRouter initialEntries={[address]}>{screen(picks)}</MemoryRouter>
      </LiveProvider>
    )
  }

  watchTheme()
  watchWindows()
  createRoot(document.getElementById('root')!).render(<StrictMode><Mock /></StrictMode>)
}

function fakeSearch(address: string, lang: string): string {
  const params = new URL(address, 'http://mock').searchParams
  if (!params.has('lang')) params.set('lang', lang)
  return `?${params}`
}
