import { useState } from 'react'
import { pictureSize, rememberPicture, type PictureSides } from './pictureSizes.js'

/**
 * A picture inside a card's text: its place shimmers until the first load and is kept at every next one. `size` — what
 * the tracker knows of it, for the first showing (BTN-2255); the size the browser found goes before it.
 */
export function CardPicture({ src, alt, size }: { src: string; alt: string; size?: PictureSides | undefined }) {
  const [settled, setSettled] = useState<{ src: string; failed: boolean } | null>(null)
  const done = settled?.src === src
  // A failed picture shows its words: a place of its size would stand empty.
  const known = done && settled.failed ? undefined : (pictureSize(src) ?? size)
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      {...known}
      className={done ? 'markdown__picture' : 'markdown__picture markdown__picture--loading'}
      onLoad={({ currentTarget }) => {
        rememberPicture(src, currentTarget)
        setSettled({ src, failed: false })
      }}
      onError={() => setSettled({ src, failed: true })}
    />
  )
}
