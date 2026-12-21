import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.js'
import sheet from '../ui/bottomSheet.css?raw'
import { ModelPart, type StatusFacts } from './ChatStatus.js'
import status from './chatStatus.css?raw'
import files from './composerFiles.css?raw'
import transcript from './transcript.css?raw'

const rule = (css: string, selector: RegExp) => new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
const hidden = rule(transcript, /\.transcript:not\(\[data-keyboard-closed\]\) \.chat:has\(textarea:focus\) \.chat__banner--accept/)

const FACTS: StatusFacts = {
  sessionId: 'a1b2c3d4',
  agent: 'claude',
  account: 'work',
  branch: 'btn-1/example',
  model: 'claude-sonnet-5-5',
  effort: 'high',
  context: { tokens: 120_000, window: 250_000 },
}

describe('the accept banner while the phone keyboard is up (BTN-1906)', () => {
  it('folds by height and opacity, takes no press and no Tab stop', () => {
    expect(hidden).toMatch(/grid-template-rows: 0fr;/)
    expect(hidden).toMatch(/opacity: 0;/)
    expect(hidden).toMatch(/visibility: hidden;/)
    expect(hidden).toMatch(/pointer-events: none;/)
    expect(hidden).toMatch(/transition: grid-template-rows var\(--motion-fold\) ease-out, opacity var\(--motion-fold\) ease-out, visibility var\(--motion-fold\);/)
  })

  it('stands still with reduced motion', () => {
    const blocks = [...transcript.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([^@]*)\}/g)].map((match) => match[1]).join('\n')
    expect(blocks).toMatch(/\.chat:has\(textarea:focus\) \.chat__banner--accept \{\s*transition: none;/)
  })
})

describe('the phone chat has no status line, a Usage sheet instead (BTN-1948)', () => {
  it('leaves nothing of the status line to the phone stylesheets', () => {
    expect(transcript).not.toMatch(/chat-status/)
    expect(status).not.toMatch(/chat-status-fold/)
  })

  it('slides the sheet up from below the screen through the appear token, and not with reduced motion', () => {
    // A sheet a finger has pulled does not play its opening again.
    expect(rule(sheet, /\.bottom-sheet\[open\]:not\(\[data-moved\]\)/)).toMatch(/animation: sheet-in var\(--motion-appear\) ease-out;/)
    expect(sheet).toMatch(/@keyframes sheet-in \{\s*from \{\s*transform: translateY\(100%\);/)
    expect(sheet).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.bottom-sheet\[open\]:not\(\[data-moved\]\),\s*\.bottom-sheet::backdrop \{\s*animation: none;/)
  })

  it('opens the "+" menu in the same sheet rather than a look of its own', () => {
    expect(files).not.toMatch(/\.attach-sheet \{/)
    expect(files).not.toMatch(/@keyframes/)
  })

  it('names the model with its effort as quiet text, not a button', () => {
    const markup = renderToStaticMarkup(createElement(ModelPart, { facts: FACTS }))
    expect(markup).toContain(t.session.chat.head.modelPart)
    expect(markup).toContain('usage-sheet__model')
    expect(markup).toContain('effort-bars')
    expect(markup).toContain(`title="${t.session.chat.head.effort}: high"`)
    expect(markup).not.toContain('<button')
    expect(markup).not.toContain('·')
  })

  it('shows no model part before the session names one', () => {
    expect(renderToStaticMarkup(createElement(ModelPart, { facts: { ...FACTS, model: null } }))).toBe('')
  })
})
