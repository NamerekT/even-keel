import { expect, it } from 'vitest'
import { fileKind, fileRef, fileTab, fileUrl, hasSource, parseFileRef, sentFile, sharedFile } from './feedFiles.js'

const urls = {
  sharedUrl: (session: string, tool: string, index: number) => `/s/${session}/${tool}/${index}`,
  sentFileUrl: (session: string, name: string) => `/f/${session}/${encodeURIComponent(name)}`,
}

it('knows what each type opens as; what the page cannot show is downloaded', () => {
  const kinds = (names: string[]) => [...new Set(names.map(fileKind))]
  expect(kinds(['audit.md', 'NOTES.MARKDOWN'])).toEqual(['markdown'])
  expect(kinds(['report.html', 'page.HTM'])).toEqual(['html'])
  expect(kinds(['order.ts', 'App.tsx', 'package.json', 'ci.yml', 'Makefile', 'Dockerfile', 'fix.patch', 'main.c', 'Program.cs'])).toEqual(['code'])
  expect(kinds(['notes.txt', 'build.log', '.env', '.env.example', '.gitignore', 'LICENSE'])).toEqual(['text'])
  expect(kinds(['logs.zip', 'a.tar.gz', 'budget.xlsx', 'rows.csv', 'paper.pdf', 'dump.bin', 'unknown'])).toEqual(['other'])
})

it('has "Preview / Source" for markdown and HTML only', () => {
  expect((['markdown', 'html', 'code', 'text', 'other'] as const).filter(hasSource)).toEqual(['markdown', 'html'])
})

it('names a file by its call and place or by its name in the inbox, and reads that back', () => {
  for (const source of [
    { session: 's-1', tool: 'toolu/1', index: 2, name: 'a b%/2.md' },
    { session: 's-1', name: 'отчёт (2).txt' },
  ]) expect(parseFileRef(fileRef(source))).toEqual(source)
  for (const ref of ['', 'src/chain/order.ts', 'shared/s-1/t/x/a.md', 'sent/s-1', 'sent/s-1/%E0%A4%A']) expect(parseFileRef(ref), ref).toBeNull()
})

it('gives the same file the same tab, its address built without its path', () => {
  const share = { caption: '', files: ['/srv/repo/.temp/a.md', 'out/b.html'], folder: '/srv/repo' }
  const file = sharedFile(share, 'call-1', 0, 's-1', urls)
  expect(file).toEqual({ ref: 'shared/s-1/call-1/0/a.md', name: 'a.md', url: '/s/s-1/call-1/0', path: '/srv/repo/.temp/a.md', sent: false })
  expect(fileTab(file)).toEqual({ kind: 'file', ref: file.ref, title: 'a.md', path: '/srv/repo/.temp/a.md' })
  expect(sharedFile(share, 'call-1', 1, 's-1', urls).path).toBe('/srv/repo/out/b.html')
  // The line of the send knows the name alone, the transcript's the path.
  const path = 'C:\\repo\\.temp\\inbox\\build.log'
  expect(sentFile(path, 's-1', urls)).toEqual({ ref: 'sent/s-1/build.log', name: 'build.log', url: '/f/s-1/build.log', path, sent: true })
  expect(sentFile('build.log', 's-1', urls).ref).toBe('sent/s-1/build.log')
  expect(fileUrl(parseFileRef(file.ref)!, urls)).toBe(file.url)
})
