import type { Box } from '../../../src/browser/place.js'

/** The longest side of a cut piece, px: an agent's model makes a larger picture smaller anyway. */
const MOST = 2_000
/** How long a moved video may take to show its frame. */
const FRAME_MS = 1_500

/** The frame on view is that of `currentTime`: a video just moved shows the old one for a while. */
export function frameReady(video: HTMLVideoElement): Promise<void> {
  if (!video.seeking) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAME_MS)
    video.addEventListener('seeked', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
  })
}

/** Cuts `box`, in the file's own pixels, out of a picture or a video's frame; `undefined` — the browser gives no pixels of it. */
export async function cropOf(media: HTMLImageElement | HTMLVideoElement, { x, y, width, height }: Box, name: string): Promise<File | undefined> {
  const by = Math.min(1, MOST / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * by))
  canvas.height = Math.max(1, Math.round(height * by))
  const to = canvas.getContext('2d')
  if (to === null) return undefined
  try {
    // A JPEG has no transparency: what the person sees through the picture is the tab's own colour.
    to.fillStyle = getComputedStyle(media.closest('.tab-frame__body') ?? media).backgroundColor
    to.fillRect(0, 0, canvas.width, canvas.height)
    to.drawImage(media, x, y, width, height, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    return blob === null ? undefined : new File([blob], name, { type: 'image/jpeg' })
  } catch {
    // A picture of another site, or an SVG that Safari takes for one.
    return undefined
  }
}
