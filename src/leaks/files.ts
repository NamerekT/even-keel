import type { BigFileHere, InstructionSection } from '../stats/leaks.js'

/** Source code a session reads and edits: a long one of these is worth splitting. Texts, data and documents are not. */
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro',
  'py', 'rb', 'php', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'groovy', 'swift', 'm', 'mm',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs', 'fs', 'vb', 'dart', 'lua', 'ex', 'exs', 'erl', 'clj', 'hs', 'ml', 'elm', 'zig', 'nim',
  'sh', 'bash', 'zsh', 'ps1', 'psm1', 'sql', 'css', 'scss', 'sass', 'less',
])

/** Folders of libraries and builds: nobody splits a file there. */
const SKIPPED_FOLDERS = new Set([
  'node_modules', 'vendor', 'vendors', 'third_party', 'third-party', 'bower_components', 'Pods', 'packages-cache',
  'dist', 'build', 'out', 'target', 'bin', 'obj', 'coverage', '.next', '.nuxt', '.svelte-kit', '.output', '__generated__', 'generated',
  '.git', '.temp',
])

/** `.gitattributes` marks of a file that is no one's code to split (Linguist's): the project's own exceptions. */
export const EXCEPTION_ATTRIBUTES = ['linguist-generated', 'linguist-vendored', 'linguist-documentation'] as const

/** A file of the project's own code, by its `/`-separated path from the repository's root. */
export function isCodeFile(path: string): boolean {
  const parts = path.split('/')
  const name = parts.at(-1)!
  if (parts.slice(0, -1).some((part) => SKIPPED_FOLDERS.has(part))) return false
  if (/\.min\.[^.]+$/i.test(name) || /\.d\.[cm]?ts$/i.test(name)) return false
  const dot = name.lastIndexOf('.')
  return dot > 0 && CODE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

/** `git grep -z -c '' <branch>`: `<branch>:<path>\0<lines>` a line; the code files over `norm` lines. */
export function parseLineCounts(out: string, branch: string, norm: number): BigFileHere[] {
  const prefix = `${branch}:`
  const found: BigFileHere[] = []
  for (const line of out.split('\n')) {
    const cut = line.indexOf('\0')
    if (cut < 0) continue
    const named = line.slice(0, cut)
    const path = named.startsWith(prefix) ? named.slice(prefix.length) : named
    const lines = Number(line.slice(cut + 1))
    if (Number.isInteger(lines) && lines > norm && isCodeFile(path)) found.push({ path, lines })
  }
  return found.sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path))
}

/** `git check-attr -z`: `<path>\0<attribute>\0<value>\0` each; the paths any of the attributes is set on. */
export function parseExceptions(out: string): Set<string> {
  const fields = out.split('\0')
  const marked = new Set<string>()
  for (let at = 0; at + 2 < fields.length; at += 3) {
    const value = fields[at + 2]
    if (value === 'set' || value === 'true') marked.add(fields[at]!)
  }
  return marked
}

/**
 * The parts of a Markdown file by its headings `#` and `##`, in their order, each with the line it begins at. A `#` in
 * a code block is no heading; the text before the first heading is the part `''`.
 */
export function headingParts(text: string): { title: string; line: number; lines: string[] }[] {
  const parts: { title: string; line: number; lines: string[] }[] = [{ title: '', line: 1, lines: [] }]
  let fenced = false
  text.split('\n').forEach((line, at) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const heading = fenced ? null : /^#{1,2}\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading !== null) parts.push({ title: heading[1]!, line: at + 1, lines: [] })
    parts.at(-1)!.lines.push(line)
  })
  return parts
}

/** `headingParts` with their UTF-8 bytes, the biggest first. */
export function sectionsOf(text: string, bytes: (text: string) => number): InstructionSection[] {
  return headingParts(text)
    .map((part) => ({ title: part.title, bytes: bytes(part.lines.join('\n')) }))
    .filter((part) => part.title !== '' || part.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
}
