import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { moreFiles, newFile, noDiff, oneFile, severalFiles } from '../../test/fixtures/bash-edit-diff.js'
import { shellEditOf, trackedEdits } from './entry.js'
import { feedFrom } from './took.js'
import { TranscriptFold } from './transcript.js'

const root = '/home/john/projects/demo'

const row = (value: object) => JSON.stringify({ cwd: root, ...value })
const call = (command: string) =>
  row({ type: 'assistant', uuid: 'u1', timestamp: '2026-12-01T10:00:00Z', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command, description: 'Change it' } }] } })
const result = (toolUseResult: object) =>
  row({ type: 'user', uuid: 'u2', timestamp: '2026-12-01T10:00:02Z', toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '' }] } })

function fold(command: string, toolUseResult: object, whole = true) {
  const transcript = new TranscriptFold(Infinity, whole)
  transcript.push(call(command))
  transcript.push(result(toolUseResult))
  return transcript.summary()
}

describe('shellEditOf', () => {
  it('counts the lines of a changed file', () => {
    expect(shellEditOf(oneFile)).toEqual({ files: [`${root}/src/a.ts`], more: 0, added: 2, removed: 1 })
  })

  it('sums several files', () => {
    expect(shellEditOf(severalFiles)).toMatchObject({ files: [`${root}/src/a.ts`, `${root}/old.html`], added: 2, removed: 3 })
  })

  it('names the files past the limit of diffs', () => {
    expect(shellEditOf(moreFiles)).toMatchObject({ files: [`${root}/docs/one.webp`, `${root}/docs/two.webp`], more: 0, added: 0 })
  })

  it('counts a new file', () => {
    expect(shellEditOf(newFile)).toMatchObject({ files: [`${root}/src/new.ts`], added: 2, removed: 0 })
  })

  it('is nothing without the field', () => {
    expect(shellEditOf(noDiff)).toBeUndefined()
    expect(shellEditOf('Error: exit 1')).toBeUndefined()
  })
})

describe('trackedEdits', () => {
  it('leaves out temporary files and writes paths as a call names them', () => {
    expect(trackedEdits([`${root}/.temp/x.mjs`, `${root}/src/a.ts`], root)).toEqual(['src/a.ts'])
  })
})

describe('a command that changed files', () => {
  it('puts the files and the size on its line, the command staying', () => {
    const line = fold("sed -i 's/old/new/' src/a.ts", oneFile).feed[0]!
    expect(line).toMatchObject({ name: 'Bash', subject: 'Change it', edit: { files: [`${root}/src/a.ts`], added: 2, removed: 1 } })
  })

  it('leaves a line without the field as it was', () => {
    expect(fold('ls', noDiff).feed[0]!.edit).toBeUndefined()
  })

  it('is told by its text when the CLI names no files, without a size', () => {
    const summary = fold("sed -i 's/old/new/' src/a.ts > /tmp/out.log", noDiff)
    expect(summary.feed[0]!.edit).toEqual({ files: [resolve(root, 'src/a.ts')], more: 0, added: 0, removed: 0 })
    expect(summary.stage).toBe('edit')
  })

  it('leaves a command that writes only temporary files alone', () => {
    expect(fold('npm run shot > .temp/shot.log', noDiff).stage).toBeNull()
  })

  it('is the stage of editing and an edit on the badge', () => {
    const summary = fold("sed -i 's/old/new/' src/a.ts", oneFile, false)
    expect(summary.stage).toBe('edit')
    expect(summary.action!.badge).toEqual({ tool: 'Edit', text: 'Edit Change it' })
  })

  it('keeps the stage of a command that is a test, a commit or a merge', () => {
    expect(fold('npm test', oneFile).stage).toBe('test')
    expect(fold('git merge dev', severalFiles).stage).toBe('merge')
  })

  it('reaches a reader that got the line while the command ran', () => {
    const transcript = new TranscriptFold(Infinity, true)
    transcript.push(call('sed -i s/a/b/ src/a.ts'))
    transcript.push(result(oneFile))
    expect(feedFrom(transcript.summary().feed, 1).edits?.t1).toMatchObject({ added: 2 })
  })
})
