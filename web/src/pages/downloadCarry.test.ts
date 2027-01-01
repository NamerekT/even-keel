// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../../../src/notice/notice.js'
import { carriedDownload, carryDownload } from './downloadCarry.js'
import { MESSAGE_FILES_BYTES } from './fileCopy.js'

const transfer = () => {
  const data = new Map<string, string>([['text/uri-list', 'http://example.com/a']])
  return {
    get types() {
      return [...data.keys()]
    },
    clearData: () => data.clear(),
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    effectAllowed: 'all' as DataTransfer['effectAllowed'],
  }
}
const carried = (more: { name?: string; size?: number } = {}) => {
  const given = transfer()
  carryDownload(given, { url: '/api/tab/download?session=s1&id=d1', name: more.name ?? 'report.pdf', size: more.size ?? 6 })
  return given
}

afterEach(() => vi.unstubAllGlobals())

describe('a download dragged out of the list (BTN-2798)', () => {
  it('goes as a file the system can save, and not as a link', () => {
    const given = carried({ name: 'a:b.pdf' })
    expect(given.types).not.toContain('text/uri-list')
    expect(given.getData('DownloadURL')).toBe(`application/octet-stream:a_b.pdf:${new URL('/api/tab/download?session=s1&id=d1', location.href).href}`)
    expect(given.effectAllowed).toBe('copy')
  })

  it('is read at the drop, under its own name', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => (asked.push(url), new Response('report')))
    const file = await carriedDownload(carried())!()
    expect([file.name, await file.text()]).toEqual(['report.pdf', 'report'])
    expect(asked).toEqual(['/api/tab/download?session=s1&id=d1'])
  })

  it('is refused without being read when a message does not take it', async () => {
    const asked = vi.fn()
    vi.stubGlobal('fetch', asked)
    const refused = await carriedDownload(carried({ size: MESSAGE_FILES_BYTES + 1 }))!().catch(noticeOf)
    expect(refused).toMatchObject({ code: 'file.overLimit', params: { name: 'report.pdf' } })
    expect(asked).not.toHaveBeenCalled()
  })

  it('is told by the service’s own word when it is not given', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ notice: { code: 'browser.appOffline', params: {} } }), { status: 409 }))
    const refused = await carriedDownload(carried())!().catch(noticeOf)
    expect(refused).toMatchObject({ code: 'browser.appOffline' })
  })

  it('is no download when the drag is another one', () => {
    expect(carriedDownload({ types: ['Files'], getData: () => '' })).toBeNull()
  })
})
