import { describe, expect, it } from 'vitest'
import type { NotifyMessage } from '../texts.js'
import { buttonDataOf, closedHtml, postOf, TEXT_MOST } from './format.js'
import { telegramTexts } from './texts.js'

const texts = telegramTexts('ru')
const ORIGIN = 'https://keel.example.com'
const question = (body: string, options: string[]): NotifyMessage => ({
  title: 'shop-app · SHOP-142',
  body,
  path: '/p/p1#SHOP-142',
  urgent: true,
  action: { id: 'AbCdEfGhIjKl', choices: options.map((label, index) => ({ id: String(index), label })), text: true },
  source: { event: 'ask', project: { id: 'p1', name: 'shop-app' }, task: 'SHOP-142' },
})

describe('postOf', () => {
  it('numbers the options in the text, puts only the numbers on buttons, then the text answer and the chat', () => {
    const post = postOf(question('Сессия ждёт ответа: Which <way>?', ['Left & up', 'Right', 'Wait']), ORIGIN, texts)
    expect(post.html).toBe('<b>shop-app · SHOP-142</b>\n\nСессия ждёт ответа: Which &lt;way&gt;?\n\n<b>1.</b> Left &amp; up\n<b>2.</b> Right\n<b>3.</b> Wait')
    expect(post.keyboard).toEqual([
      [{ text: '1', callback_data: 'a:AbCdEfGhIjKl:0' }, { text: '2', callback_data: 'a:AbCdEfGhIjKl:1' }, { text: '3', callback_data: 'a:AbCdEfGhIjKl:2' }],
      [{ text: 'Ответить текстом', callback_data: 't:AbCdEfGhIjKl' }],
      [{ text: 'Открыть чат на странице', url: 'https://keel.example.com/p/p1#SHOP-142' }],
    ])
    for (const row of post.keyboard!) for (const button of row) expect(Buffer.byteLength(button.callback_data ?? '')).toBeLessThanOrEqual(64)
  })

  it('cuts a long question with a link to the page and stays under the limit', () => {
    const post = postOf(question('x'.repeat(10_000), ['A', 'B']), ORIGIN, texts)
    expect(post.html.length).toBeLessThan(TEXT_MOST)
    expect(post.html).toContain('…\n<a href="https://keel.example.com/p/p1#SHOP-142">полностью — на странице</a>')
  })

  it('without a known address has no link and no page button', () => {
    const post = postOf(question('y'.repeat(10_000), ['A', 'B']), null, texts)
    expect(post.html).toContain('…\nполностью — на странице')
    expect(post.keyboard!.flat().some((button) => button.url !== undefined)).toBe(false)
  })

  it('puts a single choice on its own button: the account switch', () => {
    const message: NotifyMessage = { title: 'Even Keel', body: 'Лимит исчерпан', path: '/accounts', urgent: true, action: { id: 'id1', choices: [{ id: 'switch', label: 'Переключить на Spare' }], text: false }, source: { event: 'limitSwitch', project: null, task: null } }
    expect(postOf(message, ORIGIN, texts)).toEqual({
      html: '<b>Even Keel</b>\n\nЛимит исчерпан',
      keyboard: [[{ text: 'Переключить на Spare', callback_data: 'a:id1:switch' }], [{ text: 'Открыть на странице', url: 'https://keel.example.com/accounts' }]],
    })
  })

  it('a message without an action and a place has no buttons', () => {
    expect(postOf({ title: 'Even Keel', body: 'Пробное сообщение', path: '/', urgent: false, action: null }, ORIGIN, texts).keyboard).toBeNull()
  })
})

describe('buttonDataOf', () => {
  it('reads what a button sends back and nothing else', () => {
    expect(buttonDataOf('a:AbCd:1')).toEqual({ kind: 'act', id: 'AbCd', choice: '1' })
    expect(buttonDataOf('t:AbCd')).toEqual({ kind: 'text', id: 'AbCd' })
    expect(buttonDataOf('k')).toEqual({ kind: 'try' })
    for (const data of [undefined, '', 'a:AbCd', 't:AbCd:1', 'x:AbCd', 'a::1', 'a:A:1:2']) expect(buttonDataOf(data)).toBeNull()
  })
})

it('closedHtml adds the closing line in italics', () => {
  expect(closedHtml('<b>T</b>', 'Отвечено <на> странице')).toBe('<b>T</b>\n\n<i>Отвечено &lt;на&gt; странице</i>')
})
