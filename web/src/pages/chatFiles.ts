import { MAX_DRAGGED } from '../../../src/browser/tab-input.js'

/** The part of a `DataTransferItem` the chat reads: a pasted or dropped entry. */
export interface TransferItem {
  kind: string
  getAsFile(): File | null
  webkitGetAsEntry?(): { isDirectory: boolean } | null
}

const EXTENSIONS: Record<string, string> = { jpeg: 'jpg', 'svg+xml': 'svg' }

/** A drag that brings files from outside the page: their types include `Files`. */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files')
}

/** Refuses files dragged over where nothing takes them: the browser would open one dropped there. */
export function refuseFiles(event: DragEvent): void {
  if (event.defaultPrevented || !carriesFiles([...(event.dataTransfer?.types ?? [])])) return
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
}

/** Files of the person's computer:a picture or a link dragged off a page carries files too, with its address. */
export function carriesOwnFiles(types: readonly string[]): boolean {
  return carriesFiles(types) && !types.includes('text/uri-list') && !types.includes('text/html')
}

/** The MIME types of the files held over the page, as `drag` tells them; `''` where the browser tells of none (Safari). */
export function draggedTypes(items: Iterable<{ kind: string; type: string }>): string[] {
  const types = [...items].flatMap((item) => (item.kind === 'file' ? [item.type] : [])).slice(0, MAX_DRAGGED)
  return types.length > 0 ? types : ['']
}

/**
 * The files of a paste or a drop, without folders, links and text. A picture pasted from the clipboard comes as
 * `image.png` whatever it is: it is named after the moment of the paste, so different pastes do not merge into
 * `image (2).png` and the feed shows it was a paste. A drop passes no moment: its files are on disk under their own names.
 */
export function takenFiles(items: Iterable<TransferItem>, pastedAt: Date | null): File[] {
  const files = [...items].flatMap((item) => {
    if (item.kind !== 'file' || item.webkitGetAsEntry?.()?.isDirectory === true) return []
    const file = item.getAsFile()
    if (file === null) return []
    return [pastedAt === null ? file : renamed(file, pastedName(file, pastedAt))]
  })
  return pastedAt === null ? files : distinctNames(files, [])
}

export function pastedName(file: File, now: Date): string {
  const type = /^image\/(.+)$/.exec(file.type)?.[1]
  if (type === undefined || !/^image\.\w+$/i.test(file.name)) return file.name
  return pictureName(type, now)
}

function pictureName(subtype: string, now: Date): string {
  return `paste-${stampOf(now)}.${EXTENSIONS[subtype] ?? subtype}`
}

function stampOf(now: Date): string {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}

/**
 * A name that is an id with an extension: a UUID, as Safari on iOS names a video just taken
 * (`81767637326__ABE1500F-…-3A4C34246A1B.MOV`), a long number, as Chrome on Android names a shot
 * (`17959908401461786466319765353890.jpg`), or 32 hex digits.
 */
const ID_NAME = /^(?:(?:\d+_+)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{10,}|[0-9a-f]{32})\.(\w+)$/i

/**
 * The files of a picker (BTN-1899). One a phone named by an id alone is renamed after the moment it was picked, as a
 * paste is: `video-20261129-211900.mov`, `photo-20261129-211900.jpg`. The ones picked together that would share such
 * a name get `-2`, `-3`.
 */
export function pickedFiles(files: readonly File[], now: Date): File[] {
  return distinctNames(
    files.map((file) => {
      const ext = ID_NAME.exec(file.name)?.[1]
      if (ext === undefined) return file
      const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'photo' : 'file'
      return renamed(file, `${kind}-${stampOf(now)}.${ext.toLowerCase()}`)
    }),
    [],
  )
}

/** A name the page gave after a moment: `photo-…`, `video-…`, `file-…`, `paste-…`, perhaps already numbered. */
const STAMPED = /^((?:photo|video|file|paste)-\d{8}-\d{6})(?:-\d+)?(\.\w+)$/

/**
 * The files with the names the page gave after a moment made distinct (BTN-1909): from `taken`, the files already in
 * the field, and from each other — two shots of one second become `photo-…-090507.jpg` and `photo-…-090507-2.jpg`.
 * A name a person gave stays as it is, a repeated one too.
 */
export function distinctNames(files: readonly File[], taken: Iterable<string>): File[] {
  const used = new Set(taken)
  return files.map((file) => {
    const stamped = STAMPED.exec(file.name)
    if (stamped === null || !used.has(file.name)) {
      used.add(file.name)
      return file
    }
    const [, base, ext] = stamped
    let n = 2
    while (used.has(`${base}-${n}${ext}`)) n += 1
    const name = `${base}-${n}${ext}`
    used.add(name)
    return renamed(file, name)
  })
}

function renamed(file: File, name: string): File {
  return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified })
}

/** The part of a `ClipboardItem` the chat reads. */
export interface ClipboardEntry {
  types: readonly string[]
  getType(type: string): Promise<Blob>
}

export type ClipboardPictures = { files: File[] } | { problem: 'empty' | 'denied' }

/**
 * The pictures of the clipboard, read through the async clipboard API: the way in for a phone keyboard, whose clipboard
 * panel cannot paste a picture into a `<textarea>`. `read` is called before anything awaits, so it stays within the
 * press that asked for it, as Safari and Chrome require. A refusal — the permission, or no focus — is `denied`.
 */
export async function clipboardPictures(clipboard: { read(): Promise<ClipboardEntry[]> }, now: Date): Promise<ClipboardPictures> {
  let files: File[]
  try {
    const items = await clipboard.read()
    files = await Promise.all(
      items.flatMap((item) => {
        const type = item.types.find((one) => one.startsWith('image/'))
        if (type === undefined) return []
        return [item.getType(type).then((blob) => new File([blob], pictureName(type.slice('image/'.length), now), { type }))]
      }),
    )
  } catch {
    return { problem: 'denied' }
  }
  return files.length > 0 ? { files: distinctNames(files, []) } : { problem: 'empty' }
}

/** The async clipboard read, where the browser has it: HTTPS or localhost, and not every browser. */
export function clipboardReader(): { read(): Promise<ClipboardEntry[]> } | null {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  return typeof clipboard?.read === 'function' ? clipboard : null
}
