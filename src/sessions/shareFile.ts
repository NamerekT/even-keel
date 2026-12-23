import { pathsOf } from '../paths.js'
import { fileType } from './inbox.js'
import type { Share } from './share.js'

/**
 * File `index` of a share with its type, the path resolved against the call's folder, wherever it lies: the session
 * sent it on purpose. Only a path of a real `SendUserFile` call in the transcript gets here, never one from the page.
 */
export function sharedFile(share: Share, index: number, platform: NodeJS.Platform = process.platform): { path: string; type: string } | undefined {
  const named = share.files[index]
  if (named === undefined || share.folder === '') return undefined
  const paths = pathsOf(platform)
  const path = paths.resolve(share.folder, named)
  return { path, type: fileType(paths.extname(path)) }
}
