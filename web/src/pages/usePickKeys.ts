import type { RefObject } from 'react'
import { useHotkeyLayout, useWindowHotkey } from '../hotkeys/useHotkeys.js'
import type { PointMode } from './useLivePlaces.js'

/** The combination of each mode of pointing at a place. */
export type PickKeys = Readonly<Record<PointMode, string>>

/**
 * The keys of the two modes (BTN-2701), taken before the page of the tab hears them; returned for those the window does
 * not hear: the frame of a mirrored page and the desktop app. `press` turns the mode of a key on or off; `modes` are
 * those the tab has: a key of another stays the browser's.
 */
export function usePickKeys(element: RefObject<Element | null>, press: (mode: PointMode) => void, modes: readonly PointMode[] = ['element', 'area']): PickKeys {
  useWindowHotkey('pickElement', element, modes.includes('element') ? () => press('element') : null, true)
  useWindowHotkey('pickArea', element, modes.includes('area') ? () => press('area') : null, true)
  const { current } = useHotkeyLayout()
  return { element: current.pickElement, area: current.pickArea }
}
