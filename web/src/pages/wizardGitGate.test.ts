import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.js'
import { GitMissingGate, modeOptions } from './WizardRepo.js'

const gate = (missing: boolean, git: boolean) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(GitMissingGate, { missing, git })))

describe('the wizard without git on the service machine (BTN-1933, BTN-1937)', () => {
  it('says nothing under the switch when "Without git" is chosen', () => {
    expect(gate(true, false)).toBe('')
  })

  it('stays an error while a git repository is chosen', () => {
    const markup = gate(true, true)
    expect(markup).toContain(t.creation.gitMissing.replaceAll("'", '&#x27;'))
    expect(markup).toContain('role="alert"')
    expect(markup).toContain(t.creation.gitSetup)
  })

  it('says nothing while git starts', () => {
    expect(gate(false, true)).toBe('')
  })

  it('tells why "In a git repository" is greyed in its tip', () => {
    expect(modeOptions(true).map((option) => option[2])).toEqual([t.creation.gitBlocked, undefined])
    expect(modeOptions(false).map((option) => option[2])).toEqual([undefined, undefined])
  })
})
