import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EstimateSection } from './EstimateSection.js'
import { Checkpoints } from './Summary.js'

vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null }) }))

const fold = { open: true, onToggle: () => {} }

describe('/stats groups (EKR-259)', () => {
  it('a project without tasks leaves the time and quality group with no content at all, so :empty matches it', () => {
    const group = createElement('div', null, createElement(EstimateSection, { fold, tasks: [] }), createElement(Checkpoints, { fold, thresholds: [], projects: ['chats-only'] }))
    expect(renderToStaticMarkup(group)).toBe('<div></div>')
  })

  it('an empty group takes no place, so the gap round it is not doubled', () => {
    const css = readFileSync(new URL('./overview.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.stats-page__group:empty\s*\{\s*display: none;\s*\}/)
  })
})
