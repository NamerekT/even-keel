// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TaskCard } from '../../../src/tracker/card.js'
import { useCardMarkdown } from './CardText.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

type File = TaskCard['attachments'][number]
const STATE = { taskPrefixes: { own: 'ABC' }, config: { feeds: {} } }

function Probe({ file }: { file: File }) {
  return useCardMarkdown(STATE, () => {}, [file]).render(`![photo](${file.url})`)
}

let host: HTMLElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => act(async () => root.unmount()))

const shown = async (name: string, size: Pick<File, 'width' | 'height'>) => {
  const file = { file: name, name: 'photo.png', type: 'image/png', size: 1, url: `/api/tasks/ABC-1/files/${name}`, ...size }
  await act(async () => root.render(createElement(Probe, { file })))
  return host.querySelector('img')!
}
const sides = (picture: HTMLImageElement) => [picture.getAttribute('width'), picture.getAttribute('height')]

it('holds the place of the size the card gives before the picture loads (BTN-2255)', async () => {
  const picture = await shown('sized', { width: 1600, height: 900 })
  expect(sides(picture)).toEqual(['1600', '900'])
  expect(picture.className).toContain('markdown__picture--loading')
})

it('holds the common place while the tracker names no size', async () => {
  expect(sides(await shown('unsized', {}))).toEqual([null, null])
})

it('goes by the size the browser found once loaded', async () => {
  const picture = await shown('turned', { width: 900, height: 1600 })
  Object.defineProperties(picture, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } })
  await act(async () => void picture.dispatchEvent(new Event('load')))
  expect(sides(picture)).toEqual(['1600', '900'])
  expect(picture.className).toBe('markdown__picture')
})

it('leaves no empty place of the picture\'s size when it fails to load', async () => {
  const picture = await shown('broken', { width: 1600, height: 900 })
  await act(async () => void picture.dispatchEvent(new Event('error')))
  expect(sides(picture)).toEqual([null, null])
  expect(picture.className).toBe('markdown__picture')
})
