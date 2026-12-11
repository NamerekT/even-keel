import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Where a prompt too long for the command line goes, in the session's own folder: git ignores `.temp/` (`ensureIgnored`). */
export const PROMPT_DIR = '.temp/even-keel-prompts'

/** `CreateProcess` takes at most 32,767 characters of command line. */
const WINDOWS_LINE = 32_767

/**
 * What the `--bg` daemon adds to the line it spawns the session with: `<binary> --bg-pty-host <pipe> <cols> <rows> --`
 * before the CLI's own line, `--session-id <id>` in it (CLI 2.1.330). The binary is counted again on top.
 */
const DAEMON_WRAP = 512

/** Linux's `MAX_ARG_STRLEN`, one argument; the whole of argv and the environment is kept well under macOS' 1 MiB. */
const ARG_BYTES = 128 * 1024
const ARGV_BYTES = 512 * 1024

/**
 * The most a part of `promptParts` holds, in UTF-8 bytes: the CLI attaches a file named by `@"path"` whole up to
 * ~40,000 bytes and past that only tells the model to read it in parts (CLI 2.1.345, BTN-2102).
 */
export const PART_BYTES = 32_000

/** The pointer of one whole file, before prompts went in parts (BTN-1505): read back from old transcripts. */
const POINTER =
  /^Your message did not fit the command line, so Even Keel put it whole in the file (\.temp\/even-keel-prompts\/prompt-[0-9a-f-]+\.md)\. Read all of that file now, in parts if it is long, and act on it as this message\.$/

const PARTS_HEAD = /^Your message did not fit the command line, so Even Keel cut it into \d+ files? attached below\./
const PART_MENTION = /^@"(\.temp\/even-keel-prompts\/prompt-[0-9a-f-]+\.md)"$/

/**
 * Whether the line a session is spawned with fits the system's limit. On Windows it is counted as libuv quotes it
 * (`quote_cmd_arg`), at most: an argument with a space, a tab or a quote is quoted, each quote and backslash in it
 * may take a backslash more.
 */
export function commandLineFits(binary: string, args: readonly string[], platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') {
    const line = [binary, ...args].reduce((sum, arg) => sum + quotedLength(arg) + 1, 0)
    return line + binary.length + DAEMON_WRAP <= WINDOWS_LINE
  }
  const sizes = args.map((arg) => Buffer.byteLength(arg) + 1)
  return sizes.every((size) => size <= ARG_BYTES) && sizes.reduce((sum, size) => sum + size, 0) <= ARGV_BYTES
}

function quotedLength(arg: string): number {
  if (arg === '') return 2
  if (!/[ \t"]/.test(arg)) return arg.length
  const escapes = arg.match(/["\\]/g)?.length ?? 0
  return arg.length + 2 + escapes
}

/** Writes the prompt into a file of its own under `PROMPT_DIR` and gives its path from the folder, with forward slashes. */
export async function writePromptFile(cwd: string, prompt: string, now = Date.now()): Promise<string> {
  const name = `prompt-${now}-${randomBytes(4).toString('hex')}.md`
  await mkdir(join(cwd, PROMPT_DIR), { recursive: true })
  await writeFile(join(cwd, PROMPT_DIR, name), prompt, 'utf8')
  return `${PROMPT_DIR}/${name}`
}

/** The short prompt that stood for one in a file of `writePromptFile` before prompts went in parts. */
export function promptPointer(path: string): string {
  return `Your message did not fit the command line, so Even Keel put it whole in the file ${path}. Read all of that file now, in parts if it is long, and act on it as this message.`
}

/**
 * `prompt` cut into parts of at most `limit` UTF-8 bytes, which joined give it back: at the last line end of a part
 * when one is in its second half, else between two characters.
 */
export function promptParts(prompt: string, limit = PART_BYTES): string[] {
  const parts: string[] = []
  let rest = prompt
  while (Buffer.byteLength(rest) > limit) {
    let end = fittingLength(rest, limit)
    const line = rest.lastIndexOf('\n', end - 1)
    if (line + 1 >= end / 2) end = line + 1
    parts.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  return [...parts, rest]
}

/** How many UTF-16 units of `text` fit `limit` UTF-8 bytes, a surrogate pair never cut. */
function fittingLength(text: string, limit: number): number {
  let bytes = 0
  let length = 0
  for (const char of text) {
    bytes += Buffer.byteLength(char)
    if (bytes > limit) break
    length += char.length
  }
  return length
}

/** Writes `promptParts` of the prompt into files of `PROMPT_DIR`, in order; their paths from the folder. */
export async function writePromptParts(cwd: string, prompt: string, now = Date.now()): Promise<string[]> {
  const stem = `prompt-${now}-${randomBytes(4).toString('hex')}`
  await mkdir(join(cwd, PROMPT_DIR), { recursive: true })
  return Promise.all(
    promptParts(prompt).map(async (part, index) => {
      const name = `${stem}-${index + 1}.md`
      await writeFile(join(cwd, PROMPT_DIR, name), part, 'utf8')
      return `${PROMPT_DIR}/${name}`
    }),
  )
}

/**
 * The short prompt that stands for one in the files of `writePromptParts`: the CLI attaches each file named by
 * `@"path"` to the message, so the model reads the prompt without a tool call (BTN-2102).
 */
export function promptMentions(paths: string[]): string {
  const files = paths.length === 1 ? '1 file' : `${paths.length} files`
  return [
    `Your message did not fit the command line, so Even Keel cut it into ${files} attached below. Together, in order, they are this one message: act on it as such. A file that came unattached — read it whole, in parts if it is long.`,
    ...paths.map((path) => `@"${path}"`),
  ].join('\n')
}

/**
 * The prompt a `promptMentions` or an old `promptPointer` stands for, read from the session's folder; any other text,
 * or a file gone with its worktree, as it is. Only files of `PROMPT_DIR` are read: the patterns take no other path.
 */
export function expandPromptFile(text: string, cwd: string | undefined): string {
  const paths = promptPaths(text.trim())
  if (paths === null || cwd === undefined) return text
  try {
    return paths.map((path) => readFileSync(join(cwd, path), 'utf8')).join('')
  } catch {
    return text
  }
}

function promptPaths(text: string): string[] | null {
  const path = POINTER.exec(text)?.[1]
  if (path !== undefined) return [path]
  const [head = '', ...mentions] = text.split(/\r?\n/)
  if (!PARTS_HEAD.test(head) || mentions.length === 0) return null
  const paths = mentions.map((line) => PART_MENTION.exec(line.trim())?.[1])
  return paths.every((each) => each !== undefined) ? paths : null
}
