import { existsSync, readFileSync, statSync } from 'node:fs'
import { mapReplyFiles, replyParts } from '../sessions/ask.js'
import { isPicture, pictureType } from '../sessions/pictures.js'
import type { SdkContent, SdkContentBlock } from './sdk/types.js'

/** The API takes a picture of at most 5 MB in base64: a bigger one stays a path, which the model reads itself. */
const BLOCK_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4)

/**
 * `prompt` with each picture of its files block that is on disk named as `@"path"`, which the CLI attaches to a message
 * that starts a turn (BTN-2102, `docs/sessions/messages.md`, "Pictures"). Other files stay a bare path: `@` would put a log
 * or an unpacked archive into the message whole.
 */
export function mentionPictures(prompt: string, exists: (path: string) => boolean = existsSync): string {
  return mapReplyFiles(prompt, (file) => (isPicture(file) && !file.includes('"') && exists(file) ? `@"${file}"` : file))
}

/**
 * A message steered into an SDK session mid-turn: the CLI pastes its text into a tool result, where `@` attaches nothing,
 * so each picture of its files block goes as an image block before the text; none read — the text alone. `read` —
 * the picture's bytes, `undefined` when it is gone or too big for a block.
 */
export function pictureContent(prompt: string, read: (path: string) => Buffer | undefined = readPicture): SdkContent {
  const images = replyParts(prompt, null).files.flatMap((file): SdkContentBlock[] => {
    const type = pictureType(file)
    const data = type === undefined ? undefined : read(file)
    return type === undefined || data === undefined ? [] : [{ type: 'image', source: { type: 'base64', media_type: type, data: data.toString('base64') } }]
  })
  return images.length === 0 ? prompt : [...images, { type: 'text', text: prompt }]
}

function readPicture(path: string): Buffer | undefined {
  try {
    return statSync(path).size <= BLOCK_BYTES ? readFileSync(path) : undefined
  } catch {
    return undefined
  }
}
