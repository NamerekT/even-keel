// `toolUseResult` rows of a Bash result as Claude Code 2.1.358 writes them, paths and lines replaced by fakes.
import { join, resolve } from 'node:path'

const output = { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false }
// Paths as this system writes them: a command's text is resolved against the folder, and Windows adds a drive.
export const root = resolve('/home/john/projects/demo')
export const at = (file: string) => join(root, file)

const hunk = (lines: string[]) => ({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines })

export const oneFile = {
  ...output,
  bashEditDiff: {
    files: [{ filePath: at('src/a.ts'), hunks: [hunk([' keep', '-old', '+new', '+more'])] }],
    moreFiles: 0,
    changedFiles: [at('src/a.ts')],
    screened: true,
  },
}

export const severalFiles = {
  ...output,
  bashEditDiff: {
    files: [
      { filePath: at('src/a.ts'), hunks: [hunk(['-a', '+b']), hunk(['+c'])] },
      { filePath: at('old.html'), hunks: [hunk(['-<html>', '-</html>'])], deleted: true },
    ],
    moreFiles: 0,
    changedFiles: [at('src/a.ts'), at('old.html')],
    screened: true,
  },
}

/** Past its limit the CLI sends no lines of the rest, a binary file has none at all. */
export const moreFiles = {
  ...output,
  bashEditDiff: {
    files: [],
    moreFiles: 2,
    changedFiles: [at('docs/one.webp'), at('docs/two.webp')],
    screened: true,
  },
}

export const newFile = {
  ...output,
  bashEditDiff: {
    files: [{ filePath: at('src/new.ts'), hunks: [hunk(['+one', '+two'])], created: true }],
    moreFiles: 0,
    changedFiles: [at('src/new.ts')],
    createdFiles: [at('src/new.ts')],
    screened: true,
  },
}

export const noDiff = output
