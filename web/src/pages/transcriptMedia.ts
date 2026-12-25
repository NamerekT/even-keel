import type { FeedLine } from '../../../src/sessions/transcript.js'
import { imageFrom } from './chatMedia.js'
import { fileRef } from './feedFiles.js'
import { fileName } from './feedLine.js'
import type { Media } from './MediaViewer.js'
import { failedTools } from './toolGroups.js'

/** The pictures and videos the service gives for a sent file (`inboxFile`) that the chat shows by their preview; any other file is a tile (`fileKind`). */
const SENT_IMAGE = /\.(png|jpe?g|gif|webp)$/i
const SENT_VIDEO = /\.(mp4|m4v|mov|webm|ogv)$/i

/** What a file the user sends shows as in the chat: a picture or a video by its preview, anything else by a file tile. */
export const sentKind = (name: string): Media['kind'] | null => (SENT_IMAGE.test(name) ? 'image' : SENT_VIDEO.test(name) ? 'video' : null)

/** Whether a file the user sends is a picture or a video the chat shows. */
export const isSentMedia = (name: string): boolean => sentKind(name) !== null

export interface MediaUrls {
  image(tool: string, index: number): string
  file(name: string): string
  /** File `index` a session sent the user by call `tool`. */
  shared(tool: string, index: number): string
  /** The browser's own address of a picture or a video the user just sent, by its name (an object URL of the chosen file). */
  local?(name: string): string | undefined
  /** The session that holds a call or a sent file, by the call's id or the file's name; `''` — none yet. Without it no picture opens in a tab. */
  holder?(key: string): string
}

/** Where a picture is held and what gives its address there (`TabMedia.from`). */
interface Held {
  by: string
  from: (session: string) => string
}

export interface TranscriptMedia {
  /** Every picture of the transcript in its order: what tool results held, what the user sent and what the session sent. */
  items: Media[]
  /**
   * The name of each item, what it shows rather than where it stands: a sent picture by its file's name from the send to
   * the agent's read, the rest by the call; a repeated name gets `#2`, `#3` in its order. The viewer holds one by it.
   */
  keys: string[]
  /** The places in `items` of each call's pictures, by the call's id. */
  byTool: Map<string, number[]>
  /** The place in `items` of each picture and video the user sent, by its path. */
  byFile: Map<string, number>
  /** The place in `items` of each picture and video a session sent the user, by `<call id>/<index of the file>`. */
  byShare: Map<string, number>
}

const INBOX = '/.temp/inbox/'

const normalPath = (path: string): string => path.replaceAll('\\', '/').toLowerCase()
const isFullPath = (path: string): boolean => /^(?:[a-z]:)?\//i.test(path.replaceAll('\\', '/'))

/**
 * Whether two names of a picture the user sent are one file: by the full path where both know it, else by the name.
 * A read in another folder's inbox — a worktree of another task — is another file.
 */
function sameSent(a: string, b: string): boolean {
  if (isFullPath(a) && isFullPath(b)) return normalPath(a) === normalPath(b)
  return fileName(a).toLowerCase() === fileName(b).toLowerCase()
}

/**
 * The file a single-picture result of a call shows, when it may be one the user sent: in `.temp/inbox/` or known only
 * by its name. The image line of Claude has only the name, so its tool line's subject gives the full path.
 */
function readPicture(line: FeedLine, subjects: Map<string, string>): string | null {
  if (line.images !== 1) return null
  const path = [line.text, subjects.get(line.tool!) ?? ''].find(isFullPath) ?? line.text
  if (!SENT_IMAGE.test(path)) return null
  return !isFullPath(path) || normalPath(path).includes(INBOX) ? path : null
}

/**
 * `fallback` names a picture of a call that is not a `Read`, when the transcript has no tool line for it.
 *
 * A picture the user sent and the agent's read of it are one frame (BTN-1361): it stands where it first shows, and once
 * the agent read it, its address is the transcript's copy, which outlives the inbox file the worktree's cleanup takes.
 */
export function transcriptMedia(lines: FeedLine[], urls: MediaUrls, fallback: string): TranscriptMedia {
  const items: Media[] = []
  const keys: string[] = []
  const paths: (string | undefined)[] = []
  const add = (item: Media, key: string, held: Held, path?: string): number => {
    const own = keys.includes(key) ? `${key}#${keys.filter((each) => each === key || each.startsWith(`${key}#`)).length + 1}` : key
    keys.push(own)
    paths.push(path)
    const session = urls.holder?.(held.by) ?? ''
    return items.push(session === '' ? item : { ...item, tab: { ref: `${session}/${own}`, from: held.from(session) } }) - 1
  }
  const ofCall = (tool: string, index: number): Held => ({ by: tool, from: (session) => imageFrom(session, tool, index) })
  const byTool = new Map<string, number[]>()
  const byFile = new Map<string, number>()
  const byShare = new Map<string, number>()
  const failed = failedTools(lines)
  const toolTexts = new Map(lines.flatMap((line) => (line.kind === 'tool' && line.tool !== undefined ? [[line.tool, line.text]] : [])))
  const subjects = new Map(lines.flatMap((line) => (line.kind === 'tool' && line.tool !== undefined && line.subject !== undefined ? [[line.tool, line.subject]] : [])))
  const reads = lines.flatMap((line) => {
    const path = line.kind === 'image' && line.tool !== undefined ? readPicture(line, subjects) : null
    return path === null ? [] : [{ tool: line.tool!, path }]
  })
  // Each frame of a sent picture, by the file it shows; a read joins a sent one, a sent one joins only a read.
  const frames: { place: number; path: string; read: boolean }[] = []
  for (const line of lines) {
    if (line.kind === 'image' && line.tool !== undefined) {
      const path = readPicture(line, subjects)
      const frame = path === null ? undefined : frames.find((each) => sameSent(each.path, path))
      if (frame !== undefined) byTool.set(line.tool, [frame.place])
      else {
        const name = line.text || toolTexts.get(line.tool) || fallback
        const source = [line.text, subjects.get(line.tool) ?? ''].find((each) => /[\\/]/.test(each))
        const places = Array.from({ length: line.images ?? 0 }, (_, index) => add({ kind: 'image', name, url: urls.image(line.tool!, index) }, path === null ? `tool:${line.tool}/${index}` : sentKey(fileName(path)), ofCall(line.tool!, index), source))
        if (path !== null) frames.push({ place: places[0]!, path, read: true })
        byTool.set(line.tool, places)
      }
    }
    for (const file of line.files ?? []) {
      const kind = sentKind(file)
      if (kind === null || byFile.has(file)) continue
      const frame = frames.find((each) => each.read && sameSent(each.path, file))
      if (frame !== undefined) {
        byFile.set(file, frame.place)
        continue
      }
      const name = fileName(file)
      const read = reads.find((each) => sameSent(each.path, file))
      const local = urls.local?.(name) ?? urls.local?.(chosenName(name))
      // The browser's copy wins at every stage: the same bytes under a new address would load again and blink (BTN-1425).
      // A video is never read, so the inbox file is its only copy past the browser's (BTN-1704).
      const item: Media = local !== undefined
        ? { kind, name, url: local }
        : read !== undefined
          ? { kind, name, url: urls.image(read.tool, 0) }
          : { kind, name, url: urls.file(name), inbox: true }
      const place = add(item, sentKey(name), read !== undefined ? ofCall(read.tool, 0) : { by: name, from: (session) => fileRef({ session, name }) }, file)
      frames.push({ place, path: file, read: false })
      byFile.set(file, place)
    }
    if (line.share !== undefined && line.tool !== undefined && !failed.has(line.tool)) {
      line.share.files.forEach((file, index) => {
        const kind = sentKind(file)
        if (kind === null) return
        const tool = line.tool!
        const name = fileName(file)
        byShare.set(`${tool}/${index}`, add({ kind, name, url: urls.shared(tool, index) }, `share:${tool}/${index}`, { by: tool, from: (session) => fileRef({ session, tool, index, name }) }, file))
      })
    }
  }
  return { items: distinguish(items, paths), keys, byTool, byFile, byShare }
}

/**
 * Pictures named by one file name but read from different folders (`npm run shot` puts each run into its own folder)
 * are named by as many of their folders as tell each from the rest; a unique name and the same file stay as they are.
 */
function distinguish(items: Media[], paths: (string | undefined)[]): Media[] {
  const parts = paths.map((path, place) => {
    // A bare name tells no folder and may be any of the files of its name.
    if (path === undefined || !/[\\/]/.test(path) || fileName(path).toLowerCase() !== items[place]!.name.toLowerCase()) return undefined
    return path.split(/[\\/]/).filter((part) => part !== '')
  })
  return items.map((item, place) => {
    const own = parts[place]
    if (own === undefined) return item
    const suffix = (segments: string[], length: number): string => segments.slice(-length).join('/').toLowerCase()
    const whole = own.join('/').toLowerCase()
    const others = parts.filter((each): each is string[] => each !== undefined && each.join('/').toLowerCase() !== whole && suffix(each, 1) === suffix(own, 1))
    if (others.length === 0) return item
    let length = 2
    while (length < own.length && others.some((each) => suffix(each, length) === suffix(own, length))) length += 1
    return { ...item, name: own.slice(-length).join('/') }
  })
}

/**
 * The name a sent file had when chosen: the inbox saves a taken name as `name (2)` (`freeName`), and the send names the
 * chosen file while the transcript names the saved one (BTN-1904).
 */
export const chosenName = (name: string): string => name.replace(/(?: \(\d+\))+(?=\.[^.]+$|$)/, '')

const sentKey = (name: string): string => `sent:${chosenName(name).toLowerCase()}`
