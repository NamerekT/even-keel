import { useState, type ComponentProps, type ElementType } from 'react'

interface Held {
  /** What the picture on screen is, whatever its address. */
  id: string
  url: string
}

export interface HeldState {
  /** The address that has loaded last; a new object each time. */
  held: Held | null
  /** The earlier address of the same picture, on screen until `url` has loaded. */
  stale: string | null
  loaded: (url: string) => void
  broke: (url: string) => void
}

/**
 * A picture whose address may turn while it is on view: the one on screen stays until the next has loaded (BTN-1425).
 * `keep` — for good, when the next one fails.
 */
export function useHeld(id: string, url: string, keep = false): HeldState {
  const [held, setHeld] = useState<Held | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const stale = held !== null && held.id === id && held.url !== url && (keep || broken !== url) ? held.url : null
  return { held, stale, loaded: (url) => setHeld({ id, url }), broke: setBroken }
}

interface Props extends Omit<ComponentProps<'img'>, 'src' | 'onLoad' | 'onError'> {
  state: HeldState
  url: string
  /** What draws the address: `InboxImage`, which asks again by itself, or a plain `img`. */
  Picture?: ElementType
  /** Kept out of sight until it has loaded: the caller shows something in its place. */
  hidden?: boolean
  onBroken?: () => void
}

export function HeldPicture({ state: { stale, loaded, broke }, url, Picture = 'img', hidden = false, onBroken, ...picture }: Props) {
  const fails = Picture === 'img' && { onError: () => { broke(url); onBroken?.() } }
  return (
    <>
      {stale !== null && <img {...picture} src={stale} />}
      <Picture key={url} {...picture} {...fails} src={url} className={stale !== null || hidden ? 'viewer__next' : picture.className} onLoad={() => loaded(url)} />
    </>
  )
}
