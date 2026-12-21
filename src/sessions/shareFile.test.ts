import { describe, expect, it } from 'vitest'
import { shareOf } from './share.js'
import { sharedFile } from './shareFile.js'

const WORKTREE = 'D:\\Projects\\repo\\.claude\\worktrees\\abc-12'

describe('sharedFile', () => {
  const share = shareOf(
    {
      files: [
        'D:/Projects/repo/.temp/audit.md',
        'shot.PNG',
        'D:/Projects/repo-docs/.temp/frame.png',
        'dump.bin',
        '..\\..\\..\\..\\other\\notes.txt',
      ],
    },
    WORKTREE,
  )

  it('gives the file wherever it lies, resolved against the folder of the call, with its type', () => {
    expect(sharedFile(share, 0, 'win32')).toEqual({ path: 'D:\\Projects\\repo\\.temp\\audit.md', type: 'text/markdown; charset=utf-8' })
    expect(sharedFile(share, 1, 'win32')).toEqual({ path: `${WORKTREE}\\shot.PNG`, type: 'image/png' })
    expect(sharedFile(share, 2, 'win32')).toEqual({ path: 'D:\\Projects\\repo-docs\\.temp\\frame.png', type: 'image/png' })
    expect(sharedFile(share, 3, 'win32')).toEqual({ path: `${WORKTREE}\\dump.bin`, type: 'application/octet-stream' })
    expect(sharedFile(share, 4, 'win32')?.path).toBe('D:\\Projects\\other\\notes.txt')
    expect(sharedFile(shareOf({ files: ['/srv/docs/.temp/a.md'] }, '/srv/repo/.claude/worktrees/t'), 0, 'linux')?.path).toBe('/srv/docs/.temp/a.md')
  })

  it('gives a video its type, so the page plays it in place (BTN-2203)', () => {
    const videos = shareOf({ files: ['a.mp4', 'a.m4v', 'a.MOV', 'a.webm', 'a.ogv'] }, '/srv/repo')
    expect(videos.files.map((_, index) => sharedFile(videos, index, 'linux')?.type)).toEqual(['video/mp4', 'video/mp4', 'video/quicktime', 'video/webm', 'video/ogg'])
  })

  it('refuses a missing index and a call without its folder', () => {
    expect(sharedFile(share, 9, 'win32')).toBeUndefined()
    expect(sharedFile(shareOf({ files: ['/srv/a.md'] }, ''), 0, 'linux')).toBeUndefined()
  })
})
