import { megabytes } from '../notice/en.js'
import { EditRefused } from './editor.js'

/**
 * What a session does after a refused attachment (BTN-2205). Every such refusal comes before the call's first write, so
 * the comment is not lost: it goes again without the file. `HubMcp.write` finds a refused attachment by this text.
 */
export const ATTACH_REFUSED = 'Nothing was written. Do not retry with the same file: send the call again without it, or with a small picture instead'

const sizeText = (bytes: number) => (bytes < 1024 * 1024 ? `${bytes} B` : `${megabytes(bytes)} MB`)

export function fileTooLarge(name: string, size: number, limit: number): EditRefused {
  return new EditRefused(`"${name}" is ${sizeText(size)}, more than the attachment limit of ${sizeText(limit)} a file. ${ATTACH_REFUSED}`)
}

/** `held` — what sessions have in the task already, `added` — what the call brings on top. */
export function taskCeiling(added: number, held: number, ceiling: number): EditRefused {
  const had = held === 0 ? '' : ` on top of the ${sizeText(held)} already there`
  return new EditRefused(`the files are ${sizeText(added)}${had}, more than the ${sizeText(ceiling)} sessions may attach to one task. ${ATTACH_REFUSED}`)
}
