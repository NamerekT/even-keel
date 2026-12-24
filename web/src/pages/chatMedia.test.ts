import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { mediaTab, mediaUrl } from './chatMedia.js'
import type { Media } from './MediaViewer.js'
import { transcriptMedia } from './transcriptMedia.js'

const at = '2026-01-01T12:00:00.000Z'
const inbox = '/srv/repo/.temp/inbox'
const addresses = {
  imageUrl: (session: string, tool: string, index: number) => `/image/${session}/${tool}/${index}`,
  sentFileUrl: (session: string, name: string) => `/sent/${session}/${name}`,
  sharedUrl: (session: string, tool: string, index: number) => `/shared/${session}/${tool}/${index}`,
}
/** The feed's addresses in session `s-1`, or `s-0` for what a call before the handoff left. */
const holder = (key: string) => (key.startsWith('old') ? 's-0' : 's-1')
const urls = {
  image: (tool: string, index: number) => addresses.imageUrl(holder(tool), tool, index),
  file: (name: string) => addresses.sentFileUrl(holder(name), name),
  shared: (tool: string, index: number) => addresses.sharedUrl(holder(tool), tool, index),
  holder,
}
const media = (lines: FeedLine[], more: object = {}) => transcriptMedia(lines, { ...urls, ...more }, 'Picture').items
const shared: FeedLine = { at, kind: 'tool', text: 'SendUserFile', tool: 'call/1', share: { caption: 'Look', files: ['/srv/repo/after.png', '/srv/repo/tour.mp4'], folder: '/srv/repo' } } as FeedLine

describe('what a tab of a picture is known by (BTN-2387)', () => {
  it('names every picture by its session and gives an address that needs no feed', () => {
    const items = media([
      { at, kind: 'image', text: 'before.png', tool: 'old-1', images: 2 },
      shared,
      { at, kind: 'prompt', text: 'Look', files: [`${inbox}/order.png`] },
    ])
    expect(items.map((each) => each.tab?.ref)).toEqual(['s-0/tool:old-1/0', 's-0/tool:old-1/1', 's-1/share:call/1/0', 's-1/share:call/1/1', 's-1/sent:order.png'])
    expect(items.map((each) => mediaUrl(each.tab!.from, addresses))).toEqual(items.map((each) => each.url))
  })

  it('keeps the name of a sent picture from the send to the read, the address turning to the copy that outlives the file', () => {
    const local = { local: () => 'blob:order' }
    const sent: FeedLine = { at, kind: 'prompt', text: 'Look', files: ['order.png'] }
    const landed: FeedLine = { ...sent, files: [`${inbox}/order (2).png`] }
    const read: FeedLine = { at, kind: 'image', text: `${inbox}/order (2).png`, tool: 'read-1', images: 1 }
    const [before, after, last] = [media([sent], local), media([landed], local), media([landed, read], local)].map(([first]) => first!.tab!)
    expect(new Set([before!.ref, after!.ref, last!.ref]).size).toBe(1)
    expect(mediaUrl(after!.from, addresses)).toBe('/sent/s-1/order (2).png')
    expect(mediaUrl(last!.from, addresses)).toBe('/image/s-1/read-1/0')
  })

  it('tells two sends of one name apart', () => {
    const items = media([
      { at, kind: 'prompt', text: 'One', files: [`${inbox}/a/shot.png`] },
      { at, kind: 'prompt', text: 'Two', files: [`${inbox}/b/shot.png`] },
    ])
    expect(new Set(items.map((each) => each.tab?.ref)).size).toBe(2)
  })

  it('gives none while the chat has no session yet: there is nothing to open again', () => {
    expect(media([shared], { holder: () => '' }).map((each) => each.tab)).toEqual([undefined, undefined])
  })

  it('takes no address it did not write', () => {
    expect(mediaUrl('image/s-1/call-1/x', addresses)).toBeNull()
    expect(mediaUrl('blob:order', addresses)).toBeNull()
    expect(mediaUrl('image/%E0%A4%A/call-1/0', addresses)).toBeNull()
  })
})

describe('the tab of pictures', () => {
  const item = (name: string, tab = true): Media => ({ kind: 'image', name, url: `/${name}`, ...(tab && { tab: { ref: `s-1/${name}`, from: `sent/s-1/${name}` } }) })

  it('one is its own tab, several are one with their count', () => {
    expect(mediaTab([item('a.png')])).toEqual({ kind: 'media', ref: 's-1/a.png', title: 'a.png', media: [{ kind: 'image', name: 'a.png', ref: 's-1/a.png', from: 'sent/s-1/a.png' }] })
    const group = mediaTab([item('a.png'), item('b.png')])
    expect(group).toMatchObject({ ref: 'group/s-1/a.png', title: '2 pictures' })
    expect(group?.media).toHaveLength(2)
  })

  it('there is none of what cannot be opened again', () => {
    expect(mediaTab([item('a.png', false)])).toBeNull()
  })
})
