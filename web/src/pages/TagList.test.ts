// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRisky } from '../../../src/browser/risky.js'
import { TagList } from './TagList.js'
import { changed, edited, rebase, reverted, sent, type Draft } from './settingsDraft.js'
import { sameBy } from './settingsParts.js'
import { TableDraft } from './settingsTableDraft.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const same = sameBy(['words'])
const FACTORY = ['send', 'pay', 'delete']

let root: Root
let host: HTMLElement
let draft: Draft
let undo: () => void
let submitted: number

function Form({ start, props }: { start: string; props: Partial<Parameters<typeof TagList>[0]> }) {
  const saved = { words: start }
  const [own, setOwn] = useState<Draft>(() => rebase(undefined, saved, same))
  draft = own
  undo = () => setOwn((now) => reverted(now, saved, ['words']))
  const setDraft = (next: Draft | ((before: Draft) => Draft)) => setOwn(next)
  return createElement(
    TableDraft.Provider,
    { value: { draft: own, setDraft: setDraft as never } },
    createElement('form', { onSubmit: (event) => { event.preventDefault(); submitted += 1 } },
      createElement(TagList, { field: 'words', label: 'Words', value: own.edit.words as string, add: 'Find or add a word', empty: 'no words', onChange: (value) => setOwn((now) => edited(now, 'words', value)), ...props })),
  )
}

const show = (start: string[], props: Partial<Parameters<typeof TagList>[0]> = {}) => act(async () => root.render(createElement(Form, { start: start.join('\n'), props })))
const field = () => host.querySelector<HTMLInputElement>('.tag-list__input')!
const add = () => host.querySelector<HTMLButtonElement>('.tag-list__add')!
const items = () => [...host.querySelectorAll<HTMLElement>('.tag-list__tag')]
const seen = () => items().filter((item) => !item.hidden).map((item) => item.textContent)
const stored = () => (sent(draft, ['words']).form.words as string).split('\n').filter(Boolean)
const isChanged = () => changed(draft, ['words'], same).length > 0

const type = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const press = async (element: Element, key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  await act(async () => void element.dispatchEvent(event))
  return event
}
const open = async (name: string) => {
  await act(async () => items().find((item) => item.textContent === name)!.querySelector<HTMLButtonElement>('.tag-list__text')!.click())
  return host.querySelector<HTMLInputElement>('.tag-list__edit')!
}

beforeEach(() => {
  submitted = 0
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('finding in the list', () => {
  it('narrows the tags as it is typed and changes nothing in the setting', async () => {
    await show(['send', 'pay', 'paid'])
    await type(field(), 'PA')
    expect(seen()).toEqual(['pay', 'paid'])
    expect([...host.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['pa', 'pa'])
    expect(isChanged()).toBe(false)
    expect(add().disabled).toBe(false)
  })

  it('finds a word by the text of a button', async () => {
    await show(['отправ*', 'оплат*'], { finds: (word, label) => isRisky(label, [word]) })
    await type(field(), 'Оплатить заказ')
    expect(seen()).toEqual(['оплат*'])
    expect(isChanged()).toBe(false)
  })

  it('clears by Escape, which then does not close what is around it', async () => {
    await show(['send', 'pay'])
    await type(field(), 'pay')
    expect((await press(field(), 'Escape')).defaultPrevented).toBe(true)
    expect(field().value).toBe('')
    expect(seen()).toEqual(['send', 'pay'])
    expect((await press(field(), 'Escape')).defaultPrevented).toBe(false)
  })

  it('says that nothing is like it, and what an empty list means', async () => {
    await show(['send'])
    await type(field(), 'tweet')
    expect(seen()).toEqual([])
    expect(host.querySelector('.tag-list__empty')!.textContent).toBe('Nothing like it in the list')
    await act(async () => root.render(null))
    await show([])
    expect(host.querySelector('.tag-list__empty')!.textContent).toBe('no words')
  })
})

describe('adding', () => {
  it.each(['Enter', 'the button'])('by %s puts the value first, clears the field and does not submit the form', async (way) => {
    await show(['send'])
    await type(field(), ' tweet ')
    if (way === 'Enter') await press(field(), 'Enter')
    else await act(async () => add().click())
    expect(stored()).toEqual(['tweet', 'send'])
    expect(field().value).toBe('')
    expect(submitted).toBe(0)
  })

  it('refuses a repeat in any case and marks it in the list', async () => {
    await show(['Send', 'resend'])
    await type(field(), 'send')
    expect(items().filter((item) => item.classList.contains('tag-list__tag--same')).map((item) => item.textContent)).toEqual(['Send'])
    expect(add().disabled).toBe(true)
    expect(add().textContent).toBe('Already here')
    await press(field(), 'Enter')
    expect(stored()).toEqual(['Send', 'resend'])
    expect(submitted).toBe(0)
  })

  it('refuses a value that is built in, and keeps it out of the draft (BTN-2565)', async () => {
    await show(['Acme'], { builtin: { values: ['Tally'], already: 'Already built in' } })
    await type(field(), 'tally')
    expect(add().textContent).toBe('Already built in')
    expect(add().disabled).toBe(true)
    await press(field(), 'Enter')
    expect(stored()).toEqual(['Acme'])
    expect(isChanged()).toBe(false)
  })

  it('keeps a value typed and not added in the draft, and the undo of the field takes it back', async () => {
    await show(['send'])
    await type(field(), 'tweet')
    expect(isChanged()).toBe(true)
    expect(stored()).toEqual(['tweet', 'send'])
    await act(async () => undo())
    expect(field().value).toBe('')
    expect(isChanged()).toBe(false)
  })
})

describe('a tag', () => {
  it('is changed in place by Enter', async () => {
    await show(['send', 'pay'])
    const input = await open('pay')
    await type(input, 'pay*')
    await press(input, 'Enter')
    expect(stored()).toEqual(['send', 'pay*'])
    expect(host.querySelector('.tag-list__edit')).toBeNull()
    expect(submitted).toBe(0)
  })

  it('is kept as typed when the focus leaves it', async () => {
    await show(['send'])
    const input = await open('send')
    await type(input, 'sent')
    await act(async () => input.blur())
    expect(stored()).toEqual(['sent'])
  })

  it('gets its value back by Escape', async () => {
    await show(['send'])
    const input = await open('send')
    await type(input, 'sent')
    expect((await press(input, 'Escape')).defaultPrevented).toBe(true)
    expect(seen()).toEqual(['send'])
    expect(isChanged()).toBe(false)
  })

  it.each([['blank', ' '], ['a repeat', 'PAY']])('does not take %s: Enter leaves it open, leaving it puts the value back', async (_name, text) => {
    await show(['send', 'pay'])
    const input = await open('send')
    await type(input, text)
    await press(input, 'Enter')
    expect(input.isConnected).toBe(true)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    await act(async () => input.blur())
    expect(stored()).toEqual(['send', 'pay'])
  })

  it('goes with its cross', async () => {
    await show(['send', 'pay'])
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Remove send"]')!.click())
    expect(stored()).toEqual(['pay'])
  })
})

describe('a list Even Keel came with', () => {
  it('shows own values first, the newest at the head, then the factory ones by the alphabet', async () => {
    await show(['older', ...FACTORY], { factory: FACTORY })
    await type(field(), 'newer')
    await press(field(), 'Enter')
    expect(seen()).toEqual(['newer', 'older', 'delete', 'pay', 'send'])
    expect(stored()).toEqual(['newer', 'older', ...FACTORY])
  })

  it('is unchanged once a removed value is added again', async () => {
    await show(FACTORY, { factory: FACTORY })
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Remove pay"]')!.click())
    expect(isChanged()).toBe(true)
    await type(field(), 'pay')
    await press(field(), 'Enter')
    expect(isChanged()).toBe(false)
  })
})

describe('a list longer than a portion', () => {
  const words = Array.from({ length: 20 }, (_, at) => `word-${String(at + 1).padStart(2, '0')}`)
  const foot = () => host.querySelector('.list-foot')
  const more = () => host.querySelector<HTMLButtonElement>('.list-foot__more')!
  const collapse = () => host.querySelector<HTMLButtonElement>('.list-foot__collapse')!

  it('shows one portion, the rest on "Show more", and the portion again on "Collapse"', async () => {
    await show(words)
    expect(seen()).toEqual(words.slice(0, 16))
    expect(more().textContent).toBe('Show 4 more')
    await act(async () => more().click())
    expect(seen()).toEqual(words)
    await act(async () => collapse().click())
    expect(seen()).toEqual(words.slice(0, 16))
  })

  it('has nothing under it when it is one portion', async () => {
    await show(words.slice(0, 16))
    expect(foot()).toBeNull()
  })

  it('finds a tag past the first portion', async () => {
    await show(words)
    await type(field(), 'word-20')
    expect(seen()).toEqual(['word-20'])
    expect(foot()).toBeNull()
  })

  it('keeps what was opened once a search is over', async () => {
    await show(words)
    await act(async () => more().click())
    await type(field(), 'word-20')
    await press(field(), 'Escape')
    expect(seen()).toEqual(words)
  })
})

describe('the suggestions', () => {
  const offers = () => [...document.querySelectorAll('.select__option')].map((option) => option.textContent)

  beforeEach(() => {
    HTMLElement.prototype.showPopover ??= () => {}
    HTMLElement.prototype.hidePopover ??= () => {}
  })

  it('open on focus without what the list holds, and a press adds one', async () => {
    await show(['v1'], { suggest: ['V1', 'v2', 'v3'] })
    await act(async () => field().focus())
    expect(offers()).toEqual(['v2', 'v3'])
    await act(async () => document.querySelectorAll<HTMLElement>('.select__option')[0]!.click())
    expect(stored()).toEqual(['v2', 'v1'])
    expect(field().value).toBe('')
  })
})
