// The files a shell call changed (`tool_calls.changed_files`), named as a file call's brief names one, temporary ones
// left out. The call's text gives them first; the CLI's list in the result (`bashEditDiff`, some models only) replaces it.
import { blocksOf, shellEditOf, trackedEdits, type Entry } from '../../src/sessions/entry.js'
import { parsedFiles } from '../../src/sessions/shell-edit.js'

export interface ShellEditRow {
  toolUseId: string
  files: string[]
}

export interface ShellEditRows {
  shellEdits: Map<string, ShellEditRow>
}

export function emptyShellEditRows(): ShellEditRows {
  return { shellEdits: new Map() }
}

const SHELLS = new Set(['Bash', 'PowerShell'])

export function noteShellEdits(rows: ShellEditRows, entry: Entry): void {
  const cwd = typeof entry.cwd === 'string' ? entry.cwd : undefined
  const note = (toolUseId: string, files: string[]) => {
    if (files.length > 0) rows.shellEdits.set(toolUseId, { toolUseId, files })
  }
  for (const block of blocksOf(entry.message?.content)) {
    if (entry.type === 'assistant' && block.type === 'tool_use' && typeof block.id === 'string' && SHELLS.has(block.name ?? '')) {
      const command = block.input?.command
      if (typeof command === 'string') note(block.id, trackedEdits(parsedFiles(command, cwd), cwd))
    } else if (entry.type === 'user' && block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      const edit = shellEditOf(entry.toolUseResult)
      if (edit !== undefined) note(block.tool_use_id, trackedEdits(edit.files, cwd))
    }
  }
}
