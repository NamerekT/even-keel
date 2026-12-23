import { useState } from 'react'

export interface PictureSides {
  width: number
  height: number
}

/**
 * The size of each picture once shown, by its address: most trackers' attachments carry none, and a description back
 * from its editor would jump as its pictures load again (BTN-2233). An attachment's file never changes under its address.
 */
const sizes = new Map<string, PictureSides>()

/**
 * A picture inside a card's text: its place shimmers until the first load and is kept at every next one. `size` — what
 * the tracker knows of it, for the first showing (BTN-2255); the size the browser found goes before it.
 */
export function CardPicture({ src, alt, size }: { src: string; alt: string; size?: PictureSides | undefined }) {
  const [settled, setSettled] = useState<{ src: string; failed: boolean } | null>(null)
  const done = settled?.src === src
  // A failed picture shows its words: a place of its size would stand empty.
  const known = done && settled.failed ? undefined : (sizes.get(src) ?? size)
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      {...known}
      className={done ? 'markdown__picture' : 'markdown__picture markdown__picture--loading'}
      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
        // An SVG without a size of its own reports none.
        if (width > 0 && height > 0) sizes.set(src, { width, height })
        setSettled({ src, failed: false })
      }}
      onError={() => setSettled({ src, failed: true })}
    />
  )
}
