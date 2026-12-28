import { useEffect, useRef, useState, type RefObject } from 'react'

/** How long an unpinned card waits for the pointer to come back to it. */
const CLOSE_MS = 200

export interface OpenFolder {
  folder: string
  /** It stays while the pointer is away. */
  pinned: boolean
  /** Opened by a hotkey: letting its modifiers go shuts it. */
  keyed: boolean
  /** The keyboard goes into it. */
  focus: boolean
}

/**
 * Which folder's card is open: pointing shows it, a press pins it; an unpinned one goes with the pointer, any with
 * Escape or a press outside it. `held` — a drag keeps it as it is.
 */
export function useFolderCard(nav: RefObject<HTMLElement | null>, held: () => boolean) {
  const [card, setCard] = useState<OpenFolder | null>(null)
  const closing = useRef<number | undefined>(undefined)
  const latest = useRef(card)
  latest.current = card

  const keep = () => window.clearTimeout(closing.current)
  const close = () => {
    keep()
    setCard(null)
  }
  const open = (folder: string, part: Partial<Omit<OpenFolder, 'folder'>> = {}) => {
    keep()
    setCard((was) =>
      was?.folder === folder ? { ...was, ...part, pinned: was.pinned || part.pinned === true } : { folder, pinned: false, keyed: false, focus: false, ...part },
    )
  }
  const pointAway = () => {
    keep()
    closing.current = window.setTimeout(() => {
      if (latest.current?.pinned === false && !held()) setCard(null)
    }, CLOSE_MS)
  }
  const pin = () => setCard((was) => (was === null ? was : { ...was, pinned: true }))
  useEffect(() => () => window.clearTimeout(closing.current), [])

  const shown = card !== null
  useEffect(() => {
    if (!shown) return
    const outside = (event: Event) => {
      const at = event.target
      if (!(at instanceof Element) || held() || at.closest('[data-folder-card], [data-folder-key], dialog') !== null) return
      close()
    }
    // On the way up, so the field of the folder's name keeps its own Escape.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || held() || latest.current === null) return
      event.preventDefault()
      const back = nav.current?.querySelector<HTMLElement>(`[data-folder-key="${latest.current.folder}"]`)
      if (nav.current?.querySelector('[data-folder-card]')?.contains(document.activeElement) === true) back?.focus()
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape)
    }
  }, [shown, nav])

  return { card, open, close, pin, keep, pointAway }
}
