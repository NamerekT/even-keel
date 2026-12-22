import { useState } from 'react'

/**
 * The size of each picture once shown, by its address: attachments carry none, and a description back from its editor
 * would jump as its pictures load again (BTN-2233). An attachment's file never changes under its address.
 */
const sizes = new Map<string, { width: number; height: number }>()

/** A picture inside a card's text: its place shimmers until the first load and is kept at every next one. */
export function CardPicture({ src, alt }: { src: string; alt: string }) {
  const [settled, setSettled] = useState<string | null>(null)
  const known = sizes.get(src)
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      {...known}
      className={settled === src ? 'markdown__picture' : 'markdown__picture markdown__picture--loading'}
      onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
        // An SVG without a size of its own reports none.
        if (width > 0 && height > 0) sizes.set(src, { width, height })
        setSettled(src)
      }}
      onError={() => setSettled(src)}
    />
  )
}
