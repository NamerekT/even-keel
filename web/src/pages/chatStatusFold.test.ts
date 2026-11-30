import { describe, expect, it } from 'vitest'
import status from './chatStatus.css?raw'
import transcript from './transcript.css?raw'

const rule = (sheet: string, selector: RegExp) => new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1] ?? ''
const hidden = rule(transcript, /\.transcript:not\(\[data-keyboard-closed\]\) \.chat:has\(textarea:focus\) :is\(\.chat-status-fold, \.chat__banner--accept\)/)

describe('the chat footer while the phone keyboard is up', () => {
  it('folds the line and the accept banner by height and opacity instead of dropping them', () => {
    expect(hidden).toMatch(/grid-template-rows: 0fr;/)
    expect(hidden).toMatch(/opacity: 0;/)
    expect(transcript).not.toMatch(/:is\(\.chat-status[^)]*\)\s*\{\s*display: none/)
  })

  it('takes no press and no Tab stop while folded', () => {
    expect(hidden).toMatch(/visibility: hidden;/)
    expect(hidden).toMatch(/pointer-events: none;/)
  })

  it('clips the line only while folded, so the context popover above it is not cut when shown', () => {
    expect(rule(status, /\.chat-status-fold__clip/)).not.toMatch(/overflow/)
    expect(rule(transcript, /\.transcript:not\(\[data-keyboard-closed\]\) \.chat:has\(textarea:focus\) \.chat-status-fold__clip/)).toMatch(/overflow: hidden;/)
  })

  it('slides back through the fold token', () => {
    const fold = rule(status, /\.chat-status-fold/)
    expect(fold).toMatch(/display: grid;/)
    expect(fold).toMatch(/grid-template-rows: 1fr;/)
    expect(fold).toMatch(/transition: grid-template-rows var\(--motion-fold\) ease-out, opacity var\(--motion-fold\) ease-out;/)
    expect(rule(status, /\.chat-status-fold__clip/)).toMatch(/min-height: 0;/)
  })

  it('slides away through the fold token, visible until the fold ends', () => {
    expect(hidden).toMatch(/transition: grid-template-rows var\(--motion-fold\) ease-out, opacity var\(--motion-fold\) ease-out, visibility var\(--motion-fold\);/)
  })

  it('stands still with reduced motion', () => {
    expect(status).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.chat-status-fold \{\s*transition: none;/)
    const still = /@media \(prefers-reduced-motion: reduce\) \{([^@]*)\}/g
    const blocks = [...transcript.matchAll(still)].map((match) => match[1]).join('\n')
    expect(blocks).toMatch(/\.chat:has\(textarea:focus\) :is\(\.chat-status-fold, \.chat__banner--accept\) \{\s*transition: none;/)
  })
})
