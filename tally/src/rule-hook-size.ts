import { readFileSync } from 'node:fs'
import type { HookInput } from './rule-hook.js'

export const INSTRUCTION_LIMIT = 13000
// Exact case on purpose: Linux loads neither claude.md nor agents.md, and a lowercase agents.md is usually a document.
export const isInstructionFile = (path: string) => /(?:^|[/\\])(?:CLAUDE|AGENTS)\.md$/.test(path)

export function editedInstructionSize(input: HookInput, path: string): { before: number; after: number } | null {
  if (!isInstructionFile(path)) return null
  const original = input.tool_response?.originalFile
  const before = typeof original === 'string' ? Buffer.byteLength(original) : input.tool_response?.type === 'create' ? 0 : null
  if (before === null) return null
  try {
    return { before, after: readFileSync(path).length }
  } catch {
    return null
  }
}

/** A shell edit has no original file: its size before is told by the lines of the CLI's diff, and without one not at all. */
export function shellInstructionSize(diffed: DiffedFile | undefined, path: string): { before: number; after: number } | null {
  if (!isInstructionFile(path) || diffed === undefined || !Array.isArray(diffed.hunks)) return null
  let grown = 0
  for (const hunk of diffed.hunks as { lines?: unknown }[]) {
    for (const line of Array.isArray(hunk?.lines) ? hunk.lines : []) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) grown += Buffer.byteLength(line)
      else if (line.startsWith('-')) grown -= Buffer.byteLength(line)
    }
  }
  try {
    const after = readFileSync(path).length
    return { before: diffed.created === true ? 0 : after - grown, after }
  } catch {
    return null
  }
}

export interface DiffedFile {
  filePath?: unknown
  hunks?: unknown
  created?: unknown
}

export function instructionSizeNotice(files: Record<string, number>): string {
  return `Instruction files grew beyond the ${INSTRUCTION_LIMIT}-byte ceiling: ${Object.entries(files).map(([path, bytes]) => `${path} (${bytes} bytes)`).join(', ')}. ` +
    "Move architecture details, history, task IDs and measurements into the area's document or JSDoc. " +
    'Keep principles and traps without which any task would go wrong. Do not compress prose into telegraph style or discard a needed rule for space. ' +
    'Only the user may raise the ceiling. Reduce the files; edits are still allowed.'
}
