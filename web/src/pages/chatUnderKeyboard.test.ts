import { describe, expect, it } from 'vitest'
import transcript from './transcript.css?raw'
import { TYPING } from './useChatViewport.js'

const phone = transcript.slice(transcript.indexOf('@media (max-width: 760px)'))
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const rule = (selector: string) => new RegExp(`\\n  ${escaped(selector)} \\{([^}]*)\\}`).exec(phone)?.[1] ?? ''

const fields = TYPING.split(', ').map((field) => field.replace(':focus', '')).join(', ')
const typing = `html:has(.transcript[data-keyboard-moving], .transcript:not([data-keyboard-closed]) :is(${fields}):focus)`

describe('under the phone chat while the keyboard is up (BTN-1979)', () => {
  it("paints the page's canvas as the chat for every field that moves the window", () => {
    expect(rule(typing)).toMatch(/background: var\(--surface\);/)
  })

  it('draws nothing of the page but the chat', () => {
    expect(rule(`${typing} body`)).toMatch(/visibility: hidden;/)
    expect(rule('.session-window.transcript[open]')).toMatch(/visibility: visible;/)
  })

  it("paints the window's backdrop as the chat: Safari draws it under its bars too (EKR-212)", () => {
    const backdrop = rule(`.transcript:not([data-keyboard-closed]):has(:is(${fields}):focus)::backdrop`)
    expect(backdrop).toMatch(/background: var\(--surface\);/)
    expect(backdrop).toMatch(/backdrop-filter: none;/)
  })

  it('keeps to it while the keyboard leaves, with the focus gone and the window not yet at the foot of the screen', () => {
    expect(phone).toContain('\n  .transcript[data-keyboard-moving]::backdrop,')
  })
})
