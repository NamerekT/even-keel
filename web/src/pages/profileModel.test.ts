import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { ModelRow } from '../../../src/sessions/model-view.js'
import { notice } from '../../../src/notice/notice.js'
import { effortOptions, inFieldWords, modelOf, modelOffers, modelText, offerOf, routeLines } from './profileModel.js'

const SOL: ModelRow = { title: 'GPT-6.1 Sol', efforts: ['low', 'high'], names: [{ provider: 'codex', model: 'gpt-6.1-sol' }, { provider: 'copilot', model: 'gpt-6.1-sol' }] }
const LATEST: ModelRow = { latest: 'claude-opus', title: null, efforts: null, names: [{ provider: 'claude', model: 'opus' }, { provider: 'copilot', model: 'latest:claude-opus' }] }
const TWIN = (model: string): ModelRow => ({ title: 'Twin', efforts: null, names: [{ provider: 'opencode', model }] })
const AGENTS = ['claude', 'codex', 'opencode', 'copilot']
const OFFERS = modelOffers([LATEST, SOL, TWIN('a/twin'), TWIN('b/twin')], AGENTS)
const known = { agents: AGENTS, open: ['claude'], agent: 'claude' }
const draft = (provider: string, model: string) => ({ provider, model })

describe('the model field of a profile', () => {
  it('gives every line a text of its own', () => {
    expect(OFFERS.map(({ text }) => text)).toEqual(['', 'Latest Opus', 'GPT-6.1 Sol', 'Twin (a/twin)', 'Twin (b/twin)', ...AGENTS.map((agent) => expect.stringContaining(agent === 'claude' ? 'Claude Code' : ''))])
    expect(OFFERS[2]).toMatchObject({ keywords: 'gpt-6.1-sol', agents: ['codex', 'copilot'] })
  })

  it('takes a name or an id, in the spelling of the account in use', () => {
    expect(modelOf('gpt-6.1 SOL', OFFERS, known)).toEqual(draft('codex', 'gpt-6.1-sol'))
    expect(modelOf('GPT-6.1 Sol', OFFERS, { ...known, agent: 'copilot' })).toEqual(draft('copilot', 'gpt-6.1-sol'))
    expect(modelOf('b/twin', OFFERS, known)).toEqual(draft('opencode', 'b/twin'))
    expect(modelOf(OFFERS[5]!.text, OFFERS, known)).toEqual(draft('claude', ''))
    expect(modelOf('  ', OFFERS, known)).toEqual(draft('', ''))
  })

  it.each([
    ['acme/own', known, 'opencode'],
    ['claude-opus-9', { ...known, agent: 'codex' }, 'claude'],
    ['gpt-9', known, 'codex'],
    ['something', { ...known, agent: 'codex' }, 'claude'],
    ['something', { ...known, open: [], agent: 'codex' }, 'codex'],
  ])('gives %s typed by hand to the agent it looks like', (text, of, agent) => {
    expect(modelOf(text, OFFERS, of)).toEqual(draft(agent, text))
  })

  it('shows the name of a kept id, and the id of a model no list has', () => {
    expect(modelText(OFFERS, draft('copilot', 'gpt-6.1-sol'))).toBe('GPT-6.1 Sol')
    expect(modelText(OFFERS, draft('opencode', 'latest:claude-opus'))).toBe('Latest Opus')
    expect(modelText([], draft('codex', 'latest:gpt-sol'))).toBe('Latest GPT Sol')
    expect(modelText(OFFERS, draft('codex', 'gpt-own'))).toBe('gpt-own')
    expect(modelText(OFFERS, draft('', ''))).toBe('')
  })

  it('names the model of a refusal as the field shows it', () => {
    const refusal = (model: string) => notice('profile.noEffort', { effort: 'max', model, known: [] })
    expect(inFieldWords(refusal('gpt-6.1-sol'), OFFERS, draft('codex', 'gpt-6.1-sol'))).toMatchObject({ code: 'profile.noEffort', params: { model: 'GPT-6.1 Sol', effort: 'max' } })
    expect(inFieldWords(refusal('opus'), OFFERS, draft('claude', ''))).toMatchObject({ params: { model: 'Latest Opus' } })
    const blank = notice('profile.window', { value: 'x' })
    expect(inFieldWords(blank, OFFERS, draft('codex', 'gpt-6.1-sol'))).toBe(blank)
  })

  it("lists the model's efforts with the wrong one that is chosen", () => {
    const offer = offerOf(OFFERS, draft('codex', 'gpt-6.1-sol'))
    expect(effortOptions(offer, { provider: 'codex', effort: 'high' })).toEqual(['low', 'high'])
    expect(effortOptions(offer, { provider: 'codex', effort: 'minimal' })).toEqual(['low', 'high', 'minimal'])
    expect(effortOptions(undefined, { provider: 'codex', effort: '' })).toContain('xhigh')
  })
})

describe('routeLines', () => {
  const entry = (key: string, agent: string, more: Partial<AccountEntry> = {}) => ({ key, agent, removing: false, apiKey: false, status: { loggedIn: true, subscriptionType: null }, ...more }) as AccountEntry
  const accounts = [entry('one', 'claude'), entry('two', 'claude'), entry('out', 'codex', { needsLogin: true }), entry('open', 'opencode'), entry('git', 'copilot'), entry('chat', 'codex')]
  const route = (account: string, model: string | null, effort = true) => ({ account, has: model !== null, model, effort })
  const routes = [route('one', 'opus'), route('two', 'opus'), route('out', 'x'), route('chat', null), route('open', 'a/opus'), route('git', 'opus-5', false)]

  it('joins the accounts that differ in nothing, those without the model last, the signed-out left out', () => {
    expect(routeLines(routes, accounts, { window: null })).toMatchObject([
      { agent: 'claude', model: 'opus', state: 'full' },
      { agent: 'opencode', model: 'a/opus', state: 'full' },
      { agent: 'copilot', model: 'opus-5', state: 'part', why: ['effort'] },
      { agent: 'codex', model: null, state: 'none', why: [] },
    ])
  })

  it('says where the window does not work as written', () => {
    expect(routeLines(routes, accounts, { window: 400_000 }).map(({ state, why }) => [state, why])).toEqual([['full', []], ['part', ['ceiling']], ['part', ['noWindow', 'effort']], ['none', []]])
  })
})
