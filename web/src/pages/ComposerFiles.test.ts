// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import styles from '../styles.css?raw'
import type { ClipboardEntry } from './chatFiles.js'
import { AttachButton, FileStrip } from './ComposerFiles.js'
import files from './composerFiles.css?raw'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let coarse = false
const create = vi.fn((file: File) => `blob:${file.name}`)
const revoke = vi.fn()

beforeEach(() => {
  // Reduced motion: the sheet closes at once; its way out is `BottomSheet.test.ts`'s.
  const matches = (query: string) => query.includes('reduced-motion') || (coarse && query.includes('coarse'))
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches(query), addEventListener() {}, removeEventListener() {} }))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  URL.createObjectURL = create
  URL.revokeObjectURL = revoke
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  coarse = false
  vi.clearAllMocks()
})

async function pick(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

it('opens the file picker straight from the "+" with a mouse', async () => {
  const onAttach = vi.fn()
  await act(async () => root.render(createElement(AttachButton, { sending: false, onAttach })))
  expect(host.querySelectorAll('input[type=file]')).toHaveLength(1)
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!
  expect(input.multiple).toBe(true)
  expect(input.hasAttribute('accept')).toBe(false)
  expect(host.querySelector('dialog')).toBeNull()
})

it('opens Camera, Photos and Files from the "+" on a touch screen and closes once files are picked', async () => {
  coarse = true
  const onAttach = vi.fn()
  await act(async () => root.render(createElement(AttachButton, { sending: false, onAttach })))
  expect(host.querySelector('input[type=file]')).toBeNull()
  await act(async () => host.querySelector<HTMLButtonElement>('.chat__attach')!.click())
  const sheet = host.querySelector('dialog.attach-sheet')!
  const text = t.session.chat.attachMenu
  expect([...sheet.querySelectorAll('.attach-sheet__tile')].map((tile) => tile.textContent)).toEqual([text.camera, text.photos, text.files])
  const input = (at: number) => sheet.querySelectorAll<HTMLInputElement>('input[type=file]')[at]!
  const [camera, photos, files] = [input(0), input(1), input(2)]
  expect([camera.accept, camera.getAttribute('capture'), camera.multiple]).toEqual(['image/*', 'environment', false])
  expect([photos.accept, photos.hasAttribute('capture'), photos.multiple]).toEqual(['image/*,video/*', false, true])
  expect([files.hasAttribute('accept'), files.multiple]).toEqual([false, true])
  const shot = new File(['x'], 'shot.jpg', { type: 'image/jpeg' })
  await pick(photos, [shot])
  expect(onAttach).toHaveBeenCalledWith([shot])
  expect(host.querySelector('dialog')).toBeNull()
})

async function openSheet(onAttach = vi.fn()) {
  coarse = true
  await act(async () => root.render(createElement(AttachButton, { sending: false, onAttach })))
  await act(async () => host.querySelector<HTMLButtonElement>('.chat__attach')!.click())
  return host.querySelector('dialog.attach-sheet')!
}

function clipboardWith(read: () => Promise<ClipboardEntry[]>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read } })
}

const paste = (sheet: Element) => sheet.querySelector<HTMLButtonElement>('button.attach-sheet__tile')

it('offers no Paste tile where the browser cannot read the clipboard', async () => {
  const sheet = await openSheet()
  expect(paste(sheet)).toBeNull()
  expect(sheet.querySelectorAll('.attach-sheet__tile')).toHaveLength(3)
})

it('attaches the picture of the clipboard from the Paste tile and closes the sheet', async () => {
  const png = new Blob(['png'], { type: 'image/png' })
  clipboardWith(async () => [{ types: ['image/png'], getType: async () => png }])
  const onAttach = vi.fn()
  const sheet = await openSheet(onAttach)
  expect(paste(sheet)!.textContent).toBe(t.session.chat.attachMenu.paste)
  await act(async () => paste(sheet)!.click())
  const [files] = onAttach.mock.calls[0]! as [File[]]
  expect(files.map((file) => file.type)).toEqual(['image/png'])
  expect(files[0]!.name).toMatch(/^paste-\d{8}-\d{6}\.png$/)
  expect(host.querySelector('dialog')).toBeNull()
})

it('says so in the sheet when the clipboard holds no picture or the browser refuses, and keeps the sheet open', async () => {
  const onAttach = vi.fn()
  const read = vi.fn(async (): Promise<ClipboardEntry[]> => [{ types: ['text/plain'], getType: async () => new Blob(['x']) }])
  clipboardWith(read)
  const sheet = await openSheet(onAttach)
  await act(async () => paste(sheet)!.click())
  const note = () => sheet.querySelector('.attach-sheet__state')?.textContent
  expect(note()).toBe(t.session.chat.attachMenu.pasteEmpty)
  read.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
  await act(async () => paste(sheet)!.click())
  expect(note()).toBe(t.session.chat.attachMenu.pasteDenied)
  expect(onAttach).not.toHaveBeenCalled()
  expect(host.querySelector('dialog')).not.toBeNull()
})

it('keeps the Escape of the sheet to the sheet: the editor or card around the "+" does not see it', async () => {
  coarse = true
  const outer = vi.fn()
  const button = createElement(AttachButton, { sending: false, onAttach: vi.fn() })
  await act(async () => root.render(createElement('div', { onKeyDown: outer }, button)))
  await act(async () => host.querySelector<HTMLButtonElement>('.chat__attach')!.click())
  const sheet = host.querySelector('dialog.attach-sheet')!
  await act(async () => sheet.querySelector('.panel__close')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(outer).not.toHaveBeenCalled()
  await act(async () => sheet.querySelector('.panel__close')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })))
  expect(outer).toHaveBeenCalledTimes(1)
})

it.each([
  ['a touch screen, from the sheet', true],
  ['a mouse, from the "+"', false],
])('keeps a picker closed without a file to itself on %s: neither the sheet nor the card around the "+" closes', async (_, touch) => {
  coarse = touch
  const card = vi.fn()
  const button = createElement(AttachButton, { sending: false, onAttach: vi.fn() })
  await act(async () => root.render(createElement('dialog', { onCancel: card }, button)))
  if (touch) await act(async () => host.querySelector<HTMLButtonElement>('.chat__attach')!.click())
  for (const input of host.querySelectorAll<HTMLInputElement>('input[type=file]'))
    await act(async () => input.dispatchEvent(new Event('cancel', { bubbles: true })))
  expect(card).not.toHaveBeenCalled()
  expect(host.querySelector('dialog.attach-sheet') !== null).toBe(touch)
})

it('closes the sheet only on its own close request, not on a cancel from anything inside it', async () => {
  const sheet = await openSheet()
  await act(async () => sheet.querySelector('.bottom-sheet__frame')!.dispatchEvent(new Event('cancel', { bubbles: true })))
  expect(host.querySelector('dialog.attach-sheet')).not.toBeNull()
  await act(async () => sheet.dispatchEvent(new Event('cancel', { cancelable: true })))
  expect(host.querySelector('dialog.attach-sheet')).toBeNull()
})

it('shows Camera and one tile of photos or files on an iPhone, the input without a filter', async () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1')
  try {
    const sheet = await openSheet()
    const text = t.session.chat.attachMenu
    expect([...sheet.querySelectorAll('.attach-sheet__tile')].map((tile) => tile.textContent)).toEqual([text.camera, text.library])
    const library = sheet.querySelectorAll<HTMLInputElement>('input[type=file]')[1]!
    expect([library.hasAttribute('accept'), library.hasAttribute('capture'), library.multiple]).toEqual([false, false, true])
  } finally {
    agent.mockRestore()
  }
})

it('takes the look of the field it stands in', async () => {
  await act(async () => root.render(createElement(AttachButton, { sending: true, onAttach: vi.fn(), className: 'description__attach' })))
  expect(host.querySelector('label')!.className).toBe('description__attach chat__attach chat__attach--off')
})

it('shows pictures as thumbnails, other files by extension, and frees the URL of a removed picture', async () => {
  const shot = new File(['x'], 'shot.png', { type: 'image/png' })
  const doc = new File(['x'], 'report.pdf', { type: 'application/pdf' })
  const onRemove = vi.fn()
  await act(async () => root.render(createElement(FileStrip, { files: [shot, doc], sending: false, onRemove })))
  expect(host.querySelector<HTMLImageElement>('.chat__tile--image img')!.getAttribute('src')).toBe('blob:shot.png')
  expect(host.querySelector('.chat__tile--file')!.textContent).toBe('PDFreport')
  expect(create).toHaveBeenCalledTimes(1)
  await act(async () => root.render(createElement(FileStrip, { files: [doc], sending: false, onRemove })))
  expect(revoke).toHaveBeenCalledWith('blob:shot.png')
  expect(host.querySelector('.chat__tile--image')).toBeNull()
})

it('opens a thumbnail in the viewer from its own object URL, pages through pictures and videos only, and the cross opens nothing', async () => {
  const shot = new File(['x'], 'shot.png', { type: 'image/png' })
  const doc = new File(['x'], 'report.pdf', { type: 'application/pdf' })
  const clip = new File(['x'], 'clip.mp4', { type: 'video/mp4' })
  const onRemove = vi.fn()
  await act(async () => root.render(createElement(FileStrip, { files: [shot, doc, clip], sending: false, onRemove })))
  expect(host.querySelector('.chat__tile--file button.chat__view')).toBeNull()
  await act(async () => host.querySelector<HTMLButtonElement>('.chat__tile--image .chat__unfile')!.click())
  expect(onRemove).toHaveBeenCalledWith(0)
  expect(host.querySelector('dialog.viewer')).toBeNull()

  const view = host.querySelector<HTMLButtonElement>('.chat__tile--video button.chat__view')!
  expect(view.getAttribute('aria-label')).toBe(t.session.chat.viewFile('clip.mp4'))
  // The preview asks for its first frame, which Safari on iOS draws for no `preload="metadata"` alone (BTN-1899).
  expect(view.querySelector('video')!.getAttribute('src')).toBe('blob:clip.mp4#t=0.001')
  await act(async () => view.click())
  const viewer = host.querySelector('dialog.viewer')!
  expect(viewer.querySelector('video')!.getAttribute('src')).toBe('blob:clip.mp4')
  expect(viewer.querySelector('.viewer__counter')!.textContent).toBe('2 / 2')
  await act(async () => viewer.querySelector<HTMLButtonElement>('.viewer__step')!.click())
  expect(viewer.querySelector('img')!.getAttribute('src')).toBe('blob:shot.png')
  await act(async () => viewer.querySelector<HTMLButtonElement>('.viewer__close')!.click())
  expect(host.querySelector('dialog.viewer')).toBeNull()
  expect(create).toHaveBeenCalledTimes(2)
})

// A tighter corner would paint over the arc of the box's line (BTN-1960).
it("rounds the strip's top corners as the inside of the box's 1 px line", () => {
  expect(styles).toContain('--radius-tray: calc(var(--radius-composer) - 1px);')
  expect(/\.chat__tray \{([^}]*)\}/.exec(files)?.[1]).toContain('border-radius: var(--radius-tray) var(--radius-tray) 0 0;')
})
