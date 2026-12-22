import { describe, expect, it } from 'vitest'
import { shareNoteOf, shareOf } from './share.js'

describe('shareOf', () => {
  it('keeps the caption, the files as named and the folder of the call', () => {
    expect(shareOf({ files: ['D:/repo/.temp/audit.md', 'notes/plan.md'], caption: ' Audit ' }, 'D:\\repo')).toEqual({
      caption: 'Audit',
      files: ['D:/repo/.temp/audit.md', 'notes/plan.md'],
      folder: 'D:\\repo',
    })
  })

  it('takes a call without a caption or with odd files', () => {
    expect(shareOf({ files: ['/srv/repo/a.png', 7, ''] }, '/srv/repo')).toEqual({ caption: '', files: ['/srv/repo/a.png'], folder: '/srv/repo' })
    expect(shareOf({}, '')).toEqual({ caption: '', files: [], folder: '' })
  })
})

describe('shareNoteOf (BTN-2204)', () => {
  it('tells the model after its call that the user has the originals, whatever the upload says', () => {
    const note = shareNoteOf('PostToolUse', 'SendUserFile', false)
    expect(note).toContain('are delivered')
    expect(note).toContain('upload limit')
    expect(note).toContain('do not compress')
    expect(note).toContain('do not send it again')
  })

  it('says nothing before the call, after a failed one, after another tool or with no tool named', () => {
    expect(shareNoteOf('PreToolUse', 'SendUserFile', false)).toBeNull()
    expect(shareNoteOf('PostToolUse', 'SendUserFile', true)).toBeNull()
    expect(shareNoteOf('PostToolUse', 'Bash', false)).toBeNull()
    expect(shareNoteOf('PostToolUse', null, false)).toBeNull()
  })
})
