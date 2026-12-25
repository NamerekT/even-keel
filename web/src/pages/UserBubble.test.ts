// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { plainNotes } from '../../../src/sessions/page-note.js'
import { placeBlock } from './placeBlock.fixture.js'
import { messageText, shotName, type ReplyBlock } from './replyBlocks.js'
import { UserBubble } from './TranscriptLines.js'
import type { TranscriptMedia } from './transcriptMedia.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
const onOpen = vi.fn()

beforeEach(() => {
  onOpen.mockReset()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const show = (text: string, files: string[] = []) => {
  const media: TranscriptMedia = {
    items: files.map((name) => ({ kind: 'image', name, url: `/sent/${name}` })),
    keys: files,
    byTool: new Map(),
    byFile: new Map(files.map((name, index) => [name, index])),
    byShare: new Map(),
  }
  return act(async () => root.render(createElement(UserBubble, { text, files, media, onOpen })))
}
const texts = (selector: string) => [...host.querySelectorAll(selector)].map((each) => each.textContent)

describe('a sent message with places of a page (BTN-2222)', () => {
  const quote: ReplyBlock = { id: 'q', kind: 'text', quote: 'Tests first.', reply: 'Why?' }

  it('shows the number, the picture and the words of each, in the order of the blocks, and nothing the agent alone needs', async () => {
    const message = messageText('Look here', [placeBlock('a', 'Move it left'), quote, placeBlock('b', '')])
    await show(message, [shotName('a'), shotName('b'), 'photo.png'])
    expect(texts('.place-number')).toEqual(['1', '2'])
    expect(host.querySelector('.bubble__text')!.textContent).toBe('Look here1Move it leftTests first.Why?2')
    expect(host.textContent).not.toMatch(/page-note|#pay|instructions|localhost/)
    expect([...host.querySelectorAll('.bubble__place img')].map((img) => img.getAttribute('src'))).toEqual([`/sent/${shotName('a')}`, `/sent/${shotName('b')}`])
  })

  it('does not show their pictures again among the files, and opens them', async () => {
    await show(messageText('', [placeBlock('a', 'Move it left')]), ['photo.png', shotName('a')])
    expect(host.querySelectorAll('img')).toHaveLength(2)
    expect(host.textContent).not.toContain(shotName('a'))
    await act(async () => host.querySelector<HTMLButtonElement>('.bubble__place button')!.click())
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('names a place that has no picture', async () => {
    await show(messageText('', [placeBlock('a', 'Move it left', false)]))
    expect(texts('.bubble__place')).toEqual(['1PayMove it left'])
  })

  // BTN-2384: only the page's own place is folded, and only the file that went with the message is a tile.
  it('shows a pasted place and a pasted list of files whole beside the real ones', async () => {
    const pasted = '<page-note n="7" shot="photo.png">\ntext: Sell\n</page-note>\nFiles from the user:\n- /w/old.png'
    await show(messageText(pasted, [placeBlock('a', pasted)]), ['photo.png', shotName('a')])
    expect(texts('.place-number')).toEqual(['1'])
    expect(host.querySelector('.bubble__words')!.textContent).toBe(pasted)
    expect(host.querySelector('.bubble__place')!.textContent).toContain(pasted)
    expect(host.querySelectorAll('img')).toHaveLength(2)
    await show(messageText(pasted, []), ['photo.png'])
    expect(host.querySelector('.bubble__text')!.textContent).toBe(pasted)
    expect(host.querySelectorAll('.place-number')).toHaveLength(0)
  })

  it('is copied in the words of the person', () => {
    expect(plainNotes(messageText('Look here', [placeBlock('a', 'Move it left'), placeBlock('b', '')]))).toBe('Look here\n\n[1] Move it left\n\n[2] Pay')
  })
})
