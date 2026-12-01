import { describe, expect, it } from 'vitest'
import { parseConfig } from '../config.js'
import { copiesMayStart, emptyBrief, type HubBrief } from './brief.js'

const brief = (cli: Record<string, string>, cliConsent?: string[]): HubBrief =>
  ({ ...emptyBrief(), config: { ...parseConfig({ projects: [] }), cli: cli as HubBrief['config']['cli'] }, ...(cliConsent === undefined ? {} : { cliConsent }) })

describe('copiesMayStart', () => {
  it('starts the copies when the consent was there before and only the choice of copy changed (BTN-1981)', () => {
    expect(copiesMayStart(brief({ codex: 'checked' }, ['codex']), brief({ codex: 'latest' }, ['codex']))).toBe(true)
  })

  it('starts the copies when the consent changed (BTN-1516)', () => {
    expect(copiesMayStart(brief({ codex: 'checked' }), brief({ codex: 'checked' }, ['codex']))).toBe(true)
  })

  it('leaves them alone when neither the consent nor the choice changed', () => {
    expect(copiesMayStart(brief({ codex: 'latest' }, ['codex']), brief({ codex: 'latest' }, ['codex']))).toBe(false)
  })
})
