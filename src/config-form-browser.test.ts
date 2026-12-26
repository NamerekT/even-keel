import { describe, expect, it } from 'vitest'
import { DEFAULT_RISKY } from './browser/risky.js'
import { formsOf, withAllowedSite, withOwnSite, withProjectForm, withSharedForm } from './config-form.js'
import { parseConfig } from './config.js'

const entry = { id: 'id-abc', key: 'ABC', tracker: 'builtin', repo: 'C:/example' }
const formOf = (raw: unknown) => formsOf(parseConfig(raw)).projects[entry.id]!
const sharedOf = (raw: unknown) => formsOf(parseConfig(raw)).shared

describe("the browser's sites in the project's form (BTN-2209)", () => {
  it('writes the sites and drops the key once none is left', () => {
    const raw = { projects: [entry] }
    const base = formOf(raw)
    expect(base.browser).toEqual({ own: [], allowed: [] })
    const next = withProjectForm(raw, entry.id, { ...base, browser: { own: ['staging.example.com'], allowed: [] } }, base)
    expect(next.projects).toEqual([{ ...entry, browser: { own: ['staging.example.com'] } }])
    expect(formOf(next).browser).toEqual({ own: ['staging.example.com'], allowed: [] })
    expect(withProjectForm(next, entry.id, base, formOf(next)).projects).toEqual([entry])
  })

  it('keeps a site a person allowed from the card while the form was open', () => {
    const base = formOf({ projects: [entry] })
    const meanwhile = { projects: [{ ...entry, browser: { allowed: ['docs.example.com'] } }] }
    const next = withProjectForm(meanwhile, entry.id, { ...base, browser: { own: ['staging.example.com'], allowed: [] } }, base)
    expect(formOf(next).browser).toEqual({ own: ['staging.example.com'], allowed: ['docs.example.com'] })
  })
})

describe('a site allowed from the card', () => {
  it('goes to the allowed ones of its project, once', () => {
    const raw = { projects: [entry] }
    const once = withAllowedSite(raw, entry.id, 'docs.example.com')
    expect(formOf(once).browser).toEqual({ own: [], allowed: ['docs.example.com'] })
    expect(withAllowedSite(once, entry.id, 'docs.example.com')).toEqual(once)
    expect(formOf(withAllowedSite(once, entry.id, 'example.org')).browser?.allowed).toEqual(['docs.example.com', 'example.org'])
  })
})

describe('a site made its own from the card, and taken off again', () => {
  it('goes to the own ones once, and leaves no key with the last of them', () => {
    const raw = { projects: [{ ...entry, browser: { allowed: ['docs.example.com'] } }] }
    const once = withOwnSite(raw, entry.id, 'example.org:8443', true)
    expect(formOf(once).browser).toEqual({ own: ['example.org:8443'], allowed: ['docs.example.com'] })
    expect(withOwnSite(once, entry.id, 'example.org:8443', true)).toEqual(once)
    expect(withOwnSite(once, entry.id, 'example.org', false)).toEqual(once)
    expect(withOwnSite(once, entry.id, 'example.org:8443', false)).toEqual(raw)
    const two = withOwnSite(once, entry.id, 'a.example.com', true)
    expect(formOf(withOwnSite(two, entry.id, 'example.org:8443', false)).browser?.own).toEqual(['a.example.com'])
  })
})

describe.each([
  ['browserAskRisky', 'askRisky'],
  ['browserAskSend', 'askSend'],
  ['browserAskFiles', 'askFiles'],
] as const)('%s in the shared form', (field, key) => {
  it('is on, is written when turned off, and leaves no key when on again', () => {
    const raw = { projects: [], browser: { risky: ['pay'] } }
    const base = sharedOf(raw)
    expect(base[field]).toBe(true)
    const next = withSharedForm(raw, { ...base, [field]: false }, base)
    expect(next.browser).toEqual({ risky: ['pay'], [key]: false })
    expect(sharedOf(next)[field]).toBe(false)
    expect(withSharedForm(next, base, sharedOf(next)).browser).toEqual({ risky: ['pay'] })
  })
})

describe('the question about foreign sites in the shared form', () => {
  it('is off, is written when turned on beside the words, and leaves no key when off again', () => {
    const raw = { projects: [], browser: { risky: ['pay'] } }
    const base = sharedOf(raw)
    expect(base.browserAskForeign).toBe(false)
    const next = withSharedForm(raw, { ...base, browserAskForeign: true }, base)
    expect(next.browser).toEqual({ risky: ['pay'], askForeign: true })
    expect(sharedOf(next).browserAskForeign).toBe(true)
    expect(withSharedForm(next, base, sharedOf(next)).browser).toEqual({ risky: ['pay'] })
  })
})

describe('the view of the tabs in the shared form (BTN-2480)', () => {
  it('is the mirror, and the video is written beside the rest', () => {
    const raw = { projects: [], browser: { risky: ['pay'] } }
    const base = sharedOf(raw)
    expect(base.browserVideo).toBe(false)
    const next = withSharedForm(raw, { ...base, browserVideo: true }, base)
    expect(next.browser).toEqual({ risky: ['pay'], video: true })
    expect(withSharedForm(next, base, sharedOf(next)).browser).toEqual({ risky: ['pay'] })
  })
})

describe('the words of a risky button in the shared form', () => {
  it('writes a changed list, and drops the key when it is the default again', () => {
    const raw = { projects: [] }
    const base = sharedOf(raw)
    expect(base.browserRisky).toEqual(DEFAULT_RISKY)
    const next = withSharedForm(raw, { ...base, browserRisky: ['pay', ' '] }, base)
    expect(next.browser).toEqual({ risky: ['pay'] })
    expect(withSharedForm(next, base, sharedOf(next)).browser).toBeUndefined()
  })
})
