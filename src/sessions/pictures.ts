import { extname } from 'node:path'

/** The media type of each picture a session is given as a picture, not a path (BTN-1903, BTN-2102), by extension. */
const PICTURES: Record<string, PictureType> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export type PictureType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** The media type of a picture file; `undefined` — not one. */
export function pictureType(path: string): PictureType | undefined {
  return PICTURES[extname(path).toLowerCase()]
}

export function isPicture(path: string): boolean {
  return pictureType(path) !== undefined
}
