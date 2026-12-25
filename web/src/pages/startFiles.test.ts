import { expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { sentFile, sharedFile } from './feedFiles.js'
import { startFiles } from './startFiles.js'
import { transcriptMedia } from './transcriptMedia.js'

const at = '2026-12-24T10:00:00.000Z'
const urls = {
  sharedUrl: (session: string, tool: string, index: number) => `/s/${session}/${tool}/${index}`,
  sentFileUrl: (session: string, name: string) => `/f/${session}/${encodeURIComponent(name)}`,
}
const listed = (lines: FeedLine[]) => {
  const media = transcriptMedia(lines, { image: (tool, index) => `/i/${tool}/${index}`, file: (name) => `/f/${name}`, shared: (tool, index) => `/s/${tool}/${index}`, holder: () => 's-1' }, 'picture')
  return startFiles({ lines, media, files: { sent: (path) => sentFile(path, 's-1', urls), shared: (share, tool, index) => sharedFile(share, tool, index, 's-1', urls) } })
}
const share = (tool: string, files: string[]): FeedLine => ({ kind: 'tool', at, text: 'SendUserFile', tool, share: { caption: '', files, folder: '/srv/repo' } })
const sent = (...files: string[]): FeedLine => ({ kind: 'prompt', at, text: 'Look', files })

it('has what the person and the session sent, the newest first, each file once', () => {
  const files = listed([
    sent('C:\\repo\\.temp\\inbox\\notes.txt', 'C:\\repo\\.temp\\inbox\\shot.png'),
    share('call-1', ['out/report.md', 'out/tour.webm']),
    share('call-2', ['out/report.md']),
  ])
  expect(files.map(({ name, kind }) => [name, kind])).toEqual([['report.md', 'file'], ['tour.webm', 'video'], ['notes.txt', 'file'], ['shot.png', 'image']])
  // The newest send of a file is the one that opens.
  expect(files[0]).toMatchObject({ file: { ref: 'shared/s-1/call-2/0/report.md' } })
  expect(files[1]).toMatchObject({ tab: { kind: 'media', title: 'tour.webm' } })
})

it('leaves out a folder, a send that failed and a picture a call only returned', () => {
  const failed: FeedLine = { kind: 'failed', at, text: 'File not found', tool: 'call-1' }
  expect(listed([
    share('call-1', ['gone.md']), failed, share('call-2', ['out/']),
    { kind: 'image', at, text: 'read.png', tool: 'call-3', images: 1 },
  ])).toEqual([])
})
