// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '../../../src/browser/site-book.js'
import { notice, NoticeError } from '../../../src/notice/notice.js'
import type { AppTabs } from '../desktop/bridge.js'
import { appSignIns, machineSignIns, signInWays, type SignInsSource } from '../live/signIns.js'
import { SignIns } from './SignIns.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const DAY = 86_400_000
const site = (name: string, more: Partial<SiteRow> = {}): SiteRow => ({ site: name, addresses: [name], openedAt: Date.now(), open: false, ...more })

let host: HTMLElement
let root: Root
let sites: SiteRow[]
let kept: string[]
let asked: unknown[]
const real = { ...signInWays }

/** A loader goes through its phases one render at a time: each step is its own act. */
const settle = async () => {
  for (let step = 0; step < 6; step++) await act(async () => void (await vi.advanceTimersByTimeAsync(500)))
}
const show = async (source: SignInsSource = machineSignIns('s1')) => {
  await act(async () => root.render(createElement(SignIns, { source, project: 'p', onClose: () => {} })))
  await settle()
}
const press = async (element: Element) => {
  await act(async () => void (element as HTMLElement).click())
  await settle()
}
const type = async (value: string) => {
  const input = host.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}
const rows = () => [...host.querySelectorAll('.site-logins__row')]
const names = () => rows().map((row) => row.querySelector('.site-logins__name')!.textContent)
const row = (name: string) => rows().find((each) => each.querySelector('.site-logins__name')!.textContent === name)!
const whenOf = (name: string) => row(name).querySelector('.site-logins__when')!.textContent
const keepOf = (name: string) => row(name).querySelector<HTMLButtonElement>('.site-logins__keep')!
const outOf = (name: string) => row(name).querySelector<HTMLButtonElement>('.site-logins__out')!
const all = () => host.querySelector<HTMLButtonElement>('.site-logins__all')!
const confirm = () => host.querySelector('.add-package')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 15, 12))
  sites = [site('one.example', { open: true }), site('two.example'), site('three.example', { openedAt: Date.now() - 6 * DAY, addresses: ['mail.three.example', 'docs.three.example'] })]
  kept = []
  asked = []
  signInWays.sites = async () => ({ machine: 'bench', sites })
  signInWays.kept = async () => kept
  signInWays.signOut = async (_session, out) => void asked.push(['out', out])
  signInWays.keep = async (_session, name, keep) => void asked.push(['keep', name, keep])
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(signInWays, real)
  vi.useRealTimers()
})

describe('the sign-ins window', () => {
  it('lists each site with when it was opened, under whose browser it is', async () => {
    await show()
    expect(names()).toEqual(['one.example', 'two.example', 'three.example'])
    expect(['one.example', 'two.example', 'three.example'].map(whenOf)).toEqual(['open now', 'today', '6 days ago'])
    expect(row('three.example').querySelector('.site-logins__site')!.getAttribute('title')).toBe('three.example: mail.three.example, docs.three.example')
    expect(host.querySelector('.list-window__about')!.textContent).toContain('on bench')
    // "Clear" alone does not say it: the line over the list does.
    expect(host.querySelector('.list-window__about')!.textContent).toContain('signs you both out')
  })

  it('signs out of a site at once and leaves its row in place', async () => {
    await show()
    await press(outOf('two.example'))
    expect(asked).toEqual([['out', ['two.example']]])
    expect(confirm()).toBeNull()
    expect(names()).toEqual(['one.example', 'two.example', 'three.example'])
    expect(whenOf('two.example')).toBe('Cleared')
    expect(outOf('two.example').disabled).toBe(true)
    expect(keepOf('two.example').disabled).toBe(true)
  })

  it('marks a site to keep and takes the mark back when the hub refuses it', async () => {
    await show()
    await press(keepOf('two.example'))
    expect(asked).toEqual([['keep', 'two.example', true]])
    expect(keepOf('two.example').getAttribute('aria-pressed')).toBe('true')
    signInWays.keep = async () => {
      throw new NoticeError(notice('request.noAnswer', {}))
    }
    await press(keepOf('one.example'))
    expect(keepOf('one.example').getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('asks before signing out of all but the kept, with their count', async () => {
    kept = ['one.example']
    await show()
    expect(all().textContent).toBe('Clear all but 1')
    await press(all())
    expect(confirm()!.querySelector('h2')!.textContent).toBe('Clear data of sites: 2?')
    expect(confirm()!.textContent).toContain('signed out')
    expect(asked).toEqual([])
    await press(confirm()!.querySelector('.button--danger')!)
    expect(asked).toEqual([['out', undefined]])
    expect(confirm()).toBeNull()
    expect(['one.example', 'two.example', 'three.example'].map(whenOf)).toEqual(['open now', 'Cleared', 'Cleared'])
    expect(all().disabled).toBe(true)
  })

  it('says that no site has saved anything and offers nothing to clear', async () => {
    sites = []
    await show()
    expect(host.querySelector('.list-window__none')!.textContent).toBe('No site has saved anything here yet')
    expect(all().disabled).toBe(true)
  })

  it('finds by the addresses inside a site and names a search that finds nothing', async () => {
    await show()
    await type('docs.')
    expect(names()).toEqual(['three.example'])
    await type('nothing')
    expect(names()).toEqual([])
    expect(host.querySelector('.list-window__none')!.textContent).toBe('No site with “nothing”')
  })

  it('shows why the list was not read and reads it again', async () => {
    signInWays.sites = async () => {
      throw new NoticeError(notice('browser.sitesOffline', { name: 'bench' }))
    }
    await show()
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('bench')
    expect(names()).toEqual([])
    expect(all().disabled).toBe(true)
    signInWays.sites = async () => ({ machine: 'bench', sites })
    await press([...host.querySelectorAll('button')].find((each) => each.textContent === 'Retry')!)
    expect(names()).toHaveLength(3)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('signs the app’s browser out of all but what the hub keeps at that moment', async () => {
    kept = ['one.example']
    const app = {
      sites: async () => sites,
      signOutSites: async (project: string, what: object) => void asked.push([project, what]),
    } as unknown as AppTabs
    await show(appSignIns('s1', 'p', app))
    expect(host.querySelector('.list-window__about')!.textContent).toContain('in the app')
    kept = ['one.example', 'two.example']
    await press(all())
    await press(confirm()!.querySelector('.button--danger')!)
    expect(asked).toEqual([['p', { keep: ['one.example', 'two.example'] }]])
  })

  it('tells an app built before the list to update', async () => {
    await show(appSignIns('s1', 'p', null))
    expect(host.querySelector('[role="alert"]')!.textContent).toMatch(/update/i)
    expect(all().disabled).toBe(true)
  })
})
