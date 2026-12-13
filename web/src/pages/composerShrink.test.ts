import { describe, expect, it } from 'vitest'
import transcript from './transcript.css?raw'

const phone = transcript.slice(transcript.indexOf('@media (max-width: 760px)'))
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const rule = (selector: string) => new RegExp(`\\n  ${escaped(selector)} \\{([^}]*)\\}`).exec(phone)?.[1] ?? ''

describe('a long draft on a phone in a low window (EKR-211)', () => {
  it('lets every box from the foot down to the text give way to the window', () => {
    const chain = rule('.transcript__foot, .transcript__foot > .chat, .chat__box, .chat__row:not(.chat__row--readonly)')
    expect(chain).toMatch(/flex-shrink: 1;/)
    expect(chain).toMatch(/min-height: 0;/)
  })

  it('keeps the height of what stands beside the field', () => {
    expect(rule('.transcript__foot > :not(.chat), .chat > :not(.chat__box)')).toMatch(/flex-shrink: 0;/)
  })

  it('holds a strip of the feed that yields to the field in a very low window', () => {
    expect(rule('.transcript__scroll')).toMatch(/min-height: clamp\(0px, calc\(var\(--chat-visible-height, 100dvh\) - /)
  })

  it('holds no strip of the feed over an open question, whose card does not shrink', () => {
    expect(rule('.transcript__scroll:has(~ .transcript__foot .chat__ask :is(.ask, .permission))')).toMatch(/min-height: 0;/)
  })

  it('keeps the ceiling of eight lines where there is room', () => {
    expect(rule('.chat__text')).toMatch(/max-height: calc\(8lh \+ 2 \* var\(--space-4\)\);/)
  })
})
