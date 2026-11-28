import { pathsOf } from '../paths.js'
import type { Share } from './share.js'

const TYPES: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
}

/**
 * File `index` of a share with its type, the path resolved against the call's folder, wherever it lies: the session
 * sent it on purpose. Only a path of a real `SendUserFile` call in the transcript gets here, never one from the page.
 */
export function sharedFile(share: Share, index: number, platform: NodeJS.Platform = process.platform): { path: string; type: string } | undefined {
  const named = share.files[index]
  if (named === undefined || share.folder === '') return undefined
  const paths = pathsOf(platform)
  const path = paths.resolve(share.folder, named)
  return { path, type: TYPES[paths.extname(path).toLowerCase()] ?? 'application/octet-stream' }
}
