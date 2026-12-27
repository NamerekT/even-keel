// `toolUseResult` rows of a Bash result as Claude Code 2.1.358 writes them, paths and lines replaced by fakes.

const output = { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false }
const root = '/home/john/projects/demo'

const hunk = (lines: string[]) => ({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines })

export const oneFile = {
  ...output,
  bashEditDiff: {
    files: [{ filePath: `${root}/src/a.ts`, hunks: [hunk([' keep', '-old', '+new', '+more'])] }],
    moreFiles: 0,
    changedFiles: [`${root}/src/a.ts`],
    screened: true,
  },
}

export const severalFiles = {
  ...output,
  bashEditDiff: {
    files: [
      { filePath: `${root}/src/a.ts`, hunks: [hunk(['-a', '+b']), hunk(['+c'])] },
      { filePath: `${root}/old.html`, hunks: [hunk(['-<html>', '-</html>'])], deleted: true },
    ],
    moreFiles: 0,
    changedFiles: [`${root}/src/a.ts`, `${root}/old.html`],
    screened: true,
  },
}

/** Past its limit the CLI sends no lines of the rest, a binary file has none at all. */
export const moreFiles = {
  ...output,
  bashEditDiff: {
    files: [],
    moreFiles: 2,
    changedFiles: [`${root}/docs/one.webp`, `${root}/docs/two.webp`],
    screened: true,
  },
}

export const newFile = {
  ...output,
  bashEditDiff: {
    files: [{ filePath: `${root}/src/new.ts`, hunks: [hunk(['+one', '+two'])], created: true }],
    moreFiles: 0,
    changedFiles: [`${root}/src/new.ts`],
    createdFiles: [`${root}/src/new.ts`],
    screened: true,
  },
}

export const noDiff = output
