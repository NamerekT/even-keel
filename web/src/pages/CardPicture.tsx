import { useState } from 'react'
import { pictureSize, rememberPicture } from './pictureSizes.js'

/** A picture inside a card's text: its place shimmers until the first load and is kept at every next one. */
export function CardPicture({ src, alt }: { src: string; alt: string }) {
  const [settled, setSettled] = useState<string | null>(null)
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      {...pictureSize(src)}
      className={settled === src ? 'markdown__picture' : 'markdown__picture markdown__picture--loading'}
      onLoad={({ currentTarget }) => {
        rememberPicture(src, currentTarget)
        setSettled(src)
      }}
      onError={() => setSettled(src)}
    />
  )
}
