// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { ProjectAddPage } from './ProjectAdd.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
let source: LiveSource

beforeEach(() => {
  vi.useFakeTimers()
  // The page keeps what is typed between visits (BTN-310): each test starts from a module of its own.
  vi.resetModules()
})
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const settle = async () => {
  for (let step = 0; step < 4; step++) await act(async () => void (await vi.advanceTimersByTimeAsync(700)))
}

/** `builtinOnly` — no tracker profile, so Even Keel's own tracker is picked and only the key is to type. */
async function open(builtinOnly = false) {
  source = createFakeSource('?delay=0')
  const whole = source.snapshot().state!
  const state = builtinOnly ? { ...whole, profiles: { ...whole.profiles, profiles: [] } } : whole
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: createElement(ProjectAddPage, { state }) }))))
  await settle()
}

const input = (id: string) => host.querySelector<HTMLInputElement>(`#wizard-${id}`)!

async function type(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(id), value)
    input(id).dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const addButton = () => [...host.querySelectorAll('button')].find((button) => button.textContent?.startsWith(t.wizard.add))!
const press = () => act(async () => addButton().click())
const says = (text: string) => host.textContent!.includes(text)

describe('the "Add project" button', () => {
  it('is open with fields blank, and a press names them under themselves and goes to the first', async () => {
    await open()
    expect(addButton().disabled).toBe(false)
    expect(says(t.wizard.missing.target)).toBe(false)
    expect(input('target').getAttribute('aria-invalid')).toBeNull()
    const sent = vi.spyOn(source, 'command')
    await press()
    expect(document.activeElement).toBe(input('target'))
    expect(input('target').getAttribute('aria-invalid')).toBe('true')
    expect(says(t.wizard.missing.target)).toBe(true)
    expect(sent).not.toHaveBeenCalled()
  })

  it('takes the red off a field once it is filled', async () => {
    await open()
    await press()
    await type('target', 'D:/Projects/shop')
    await settle()
    expect(says(t.wizard.missing.target)).toBe(false)
    expect(input('target').getAttribute('aria-invalid')).toBeNull()
  })

  it('asks everything again for a refused folder, then goes to it', async () => {
    await open()
    await type('target', 'D:/Projects/nope')
    await settle()
    const asked = vi.spyOn(source, 'checkProject')
    await press()
    expect(addButton().disabled).toBe(true)
    await settle()
    expect(asked).toHaveBeenCalledExactlyOnceWith(expect.anything(), true)
    expect(document.activeElement).toBe(input('target'))
  })

  it('adds the project by the same press once the new check passes', async () => {
    await open(true)
    await type('target', 'D:/Projects/shop')
    await type('project', 'SHOP')
    await settle()
    const answer = source.checkProject.bind(source)
    const asked = vi.spyOn(source, 'checkProject').mockRejectedValueOnce(new Error('offline')).mockImplementation(answer)
    await type('name', 'Shop')
    await settle()
    const sent = vi.spyOn(source, 'command')
    await press()
    await settle()
    expect(asked).toHaveBeenLastCalledWith(expect.anything(), true)
    expect(sent).toHaveBeenCalledWith('project/add', expect.objectContaining({ name: 'Shop' }))
  })

  it('says why a pool size is wrong instead of checking for ever', async () => {
    await open(true)
    await type('target', 'D:/Projects/shop')
    await type('project', 'SHOP')
    await settle()
    const slots = [...host.querySelectorAll('button')].find((button) => button.textContent === t.wizard.placeSlots)!
    await act(async () => slots.click())
    await type('slots', '')
    await settle()
    expect(addButton().disabled).toBe(false)
    expect(says(t.wizard.checking)).toBe(false)
    await press()
    expect(says(t.wizard.missing.slots)).toBe(true)
    expect(document.activeElement).toBe(input('slots'))
  })

  it('has no second button to check with', async () => {
    await open()
    await type('target', 'D:/Projects/shop')
    await settle()
    expect([...host.querySelectorAll('button')].some((button) => button.textContent === t.wizard.checkAgain)).toBe(false)
  })
})
