import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.js'
import { GitMissingGate } from './WizardRepo.js'

const gate = (git: boolean) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(GitMissingGate, { git })))

describe('the wizard without git on the service machine (BTN-1933)', () => {
  it('says it calmly when "Without git" is chosen, with the way to set git up', () => {
    const markup = gate(false)
    expect(markup).toContain(t.creation.gitAbsent)
    expect(markup).toContain('tracker-fields__status--plain')
    expect(markup).not.toContain('role="alert"')
    expect(markup).toContain(t.creation.gitSetup)
  })

  it('stays an error while a git repository is chosen', () => {
    const markup = gate(true)
    expect(markup).toContain(t.creation.gitMissing.replaceAll("'", '&#x27;'))
    expect(markup).toContain('role="alert"')
    expect(markup).toContain(t.creation.gitSetup)
  })
})
