// What a shell call changed. The CLI's own list (`bashEditDiff`) comes with some models only, so without it the
// command's text is read; that names plain writes alone and tells no size. Node only: the page does not import it.
import { isAbsolute } from 'node:path'
import { writtenFiles } from '../../plugins/agent-bridge/hooks/shell-writes.mjs'
import { shellEditOf, trackedEdits, type ShellEdit } from './entry.js'

/** The files of the working folder `command` writes by what its text plainly says, temporary ones left out. */
export function parsedFiles(command: string, cwd: string | undefined): string[] {
  if (cwd === undefined) return []
  return writtenFiles(command, cwd).filter((file) => {
    const [named] = trackedEdits([file], cwd)
    return named !== undefined && !isAbsolute(named)
  })
}

/** A shell call's edit by its result; a failed one without the CLI's list changed nothing that can be told. */
export function editOfCall(command: string, toolUseResult: unknown, failed: boolean, cwd: string | undefined): ShellEdit | undefined {
  const told = shellEditOf(toolUseResult)
  if (told !== undefined || failed) return told
  const files = parsedFiles(command, cwd)
  return files.length === 0 ? undefined : { files, more: 0, added: 0, removed: 0 }
}
