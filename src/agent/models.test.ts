import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { ModelList } from './contract.js'
import { ModelCatalog, nearest } from './models.js'

const home = { key: 'opencode', agent: 'opencode', dir: 'D:/accounts/opencode' } as AccountHome
const FREE: ModelList = { models: ['opencode/deepseek-v4.1-flash-free', 'opencode/big-pickle'], complete: true }

function catalog(answers: (ModelList | Error)[], now = { at: 0 }) {
  const asked: string[] = []
  const models = new ModelCatalog({
    list: async (each) => {
      asked.push(each.key)
      const answer = answers.shift()
      if (answer === undefined) throw new Error('asked once too often')
      if (answer instanceof Error) throw answer
      return answer
    },
    title: () => 'OpenCode',
    name: (each) => `${each.key} (named)`,
    now: () => now.at,
    log: () => {},
  })
  return { models, asked, now }
}

describe('ModelCatalog', () => {
  it('does not restore a stale in-flight list after invalidation', async () => {
    let answer!: (list: ModelList) => void
    let calls = 0
    const models = new ModelCatalog({
      list: () => ++calls === 1 ? new Promise(resolve => { answer = resolve }) : Promise.resolve(FREE),
      title: () => 'OpenCode', name: () => 'Demo', now: () => 0, log: () => {},
    })
    const old = models.of(home)
    models.invalidate(home.key)
    expect(await models.of(home)).toEqual(FREE)
    answer({ models: ['openai/denied'], complete: true })
    await old
    expect(await models.of(home)).toEqual(FREE)
    expect(calls).toBe(2)
  })

  it('tells whether each read of a list was answered (BTN-2729)', async () => {
    const told: (string | undefined)[] = []
    const answers = [new Error('session/new was refused'), FREE]
    const models = new ModelCatalog({
      list: async () => {
        const answer = answers.shift()!
        if (answer instanceof Error) throw answer
        return answer
      },
      title: () => 'Demo', name: () => 'Demo', now: () => 0, log: () => {},
      answered: (_home, error) => void told.push(error?.message),
    })
    await models.of(home)
    models.invalidate(home.key)
    await models.of(home)
    expect(told).toEqual(['session/new was refused', undefined])
  })

  it('drops a refused account catalogue without affecting another account', async () => {
    const { models, asked } = catalog([FREE, FREE, { models: ['openai/allowed'], complete: true }])
    await models.of(home)
    await models.of({ ...home, key: 'other' })
    models.invalidate(home.key)
    expect(await models.of(home)).toMatchObject({ models: ['openai/allowed'] })
    await models.of({ ...home, key: 'other' })
    expect(asked).toEqual([home.key, 'other', home.key])
  })

  describe('a complete list under half of the last one (BTN-2107)', () => {
    const list = (count: number, complete = true): ModelList => ({ models: Array.from({ length: count }, (_, at) => `openrouter/model-${at}`), complete })
    const reread = async (...answers: (ModelList | Error)[]) => {
      const { models, asked, now } = catalog(answers)
      await models.of(home)
      now.at = 10 * 60_000
      return { list: await models.of(home), kept: models.kept(home), asked: asked.length }
    }

    it('is read once more', async () => {
      expect(await reread(list(364), list(86), list(364))).toEqual({ list: list(364), kept: list(364), asked: 3 })
    })

    it('is believed the second time: the account may have signed out of a provider', async () => {
      expect(await reread(list(364), list(8), list(8))).toEqual({ list: list(8), kept: list(8), asked: 3 })
    })

    it('is not believed when the second reading fails', async () => {
      expect(await reread(list(364), list(86), new Error('timed out'))).toEqual({ list: null, kept: null, asked: 3 })
    })

    it('is not asked again for a smaller change or an incomplete list', async () => {
      expect(await reread(list(364), list(182))).toMatchObject({ list: list(182), asked: 2 })
      expect(await reread(list(364), list(5, false))).toMatchObject({ list: list(5, false), asked: 2 })
      expect(await reread(list(364, false), list(5))).toMatchObject({ list: list(5), asked: 2 })
    })
  })

  it('offers and admits the Copilot models OpenCode lists (BTN-574)', async () => {
    const listed = { models: [...FREE.models, 'github-copilot/claude-sonnet-5.5'], complete: true }
    const { models } = catalog([listed])
    expect(await models.of(home)).toEqual(listed)
    expect(await models.refusal(home, 'DEMO-1', 'github-copilot/claude-sonnet-5.5')).toBeUndefined()
  })

  it('refuses a model a complete list does not have, naming the account and what it has', async () => {
    const { models } = catalog([FREE, FREE])
    const refusal = await models.refusal(home, 'NAM-65', 'deepseek-v4.1')
    expect(refusal).toEqual({
      code: 'chain.unknownModel',
      params: { task: 'NAM-65', model: 'deepseek-v4.1', agent: 'OpenCode', account: 'opencode (named)', known: FREE.models },
    })
  })

  it('names the models of the asked provider first, the closest by name ahead', async () => {
    const listed = ['opencode/beam-free', 'opencode/big-pickle', 'openai/gpt-5.5', 'openai/gpt-6.1-sol', 'deepseek/v4', 'openai/gpt-6-sol']
    const { models } = catalog([{ models: listed, complete: true }])
    const refusal = await models.refusal(home, 'GLC-12', 'openai/gpt-6-luna')
    expect(refusal?.params.known).toEqual(['openai/gpt-6-sol', 'openai/gpt-6.1-sol', 'openai/gpt-5.5', 'opencode/beam-free', 'opencode/big-pickle', 'deepseek/v4'])
  })

  it('keeps the listed order for a model without a provider', () => {
    expect(nearest(['b/x', 'a/y', 'z'], 'gpt')).toEqual(['b/x', 'a/y', 'z'])
  })

  it("finds Copilot's dotted name by Anthropic's dashed one, the closest first (BTN-2042)", () => {
    const listed = ['gpt-6.1-sol', 'claude-opus-5.5', 'claude-haiku-5.5', 'claude-sonnet-5.5', 'claude-sonnet-5']
    expect(nearest(listed, 'claude-sonnet-5-5').slice(0, 3)).toEqual(['claude-sonnet-5.5', 'claude-sonnet-5', 'claude-opus-5.5'])
  })

  it('takes dots, dashes and underscores alike after the provider too', () => {
    expect(nearest(['openai/gpt-5.5', 'openai/gpt_6_1_sol', 'deepseek/v4'], 'openai/gpt-6.1-sol')).toEqual(['openai/gpt_6_1_sol', 'openai/gpt-5.5', 'deepseek/v4'])
  })

  it('refuses the latest of a family no version was found for, whatever the list says (BTN-2105)', async () => {
    const { models } = catalog([{ models: ['opus'], complete: false }])
    expect(await models.refusal(home, 'DEMO-1', 'latest:gpt-sol')).toMatchObject({ code: 'chain.unknownModel', params: { model: 'latest:gpt-sol' } })
    expect(models.missing({ ...home, key: 'unread' }, 'latest:gpt-sol')).toEqual([])
  })

  it('reads a list behind the caller only when none is kept or it is old', async () => {
    const { models, asked, now } = catalog([FREE, FREE])
    expect(models.kept(home)).toBeNull()
    await models.readLater(home)
    expect(models.kept(home)).toEqual(FREE)
    expect(models.readLater(home)).toBeUndefined()
    now.at = 10 * 60_000
    await models.readLater(home)
    expect(asked).toHaveLength(2)
  })

  it('tells a model missing from a kept list by that list alone, never reading one (BTN-2042)', async () => {
    const { models, asked, now } = catalog([FREE])
    expect(models.missing(home, 'opencode/big-pickle')).toBeNull()
    expect(asked).toHaveLength(0)
    await models.of(home)
    now.at = 30 * 60_000
    expect(models.missing(home, 'opencode/big-pickle')).toBeNull()
    expect(models.missing(home, 'opencode/big-pickel')).toEqual(['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free'])
    expect(asked).toHaveLength(1)
  })

  it('tells nothing missing from an incomplete list or by its unlisted models', async () => {
    const { models } = catalog([{ models: ['opus'], complete: false }, { models: ['gpt-6-luna'], unlisted: ['gpt-reserve'], complete: true }])
    const codex = { key: 'codex', agent: 'codex', dir: 'D:/accounts/codex' } as AccountHome
    await models.of(home)
    await models.of(codex)
    expect(models.missing(home, 'sonnet')).toBeNull()
    expect(models.missing(codex, 'gpt-reserve')).toBeNull()
    expect(models.missing(codex, 'gpt-6.2-astra')).toEqual(['gpt-6-luna'])
  })

  it('lets a listed model, the default and anything of an incomplete list through', async () => {
    const { models } = catalog([FREE, { models: ['opus', 'sonnet'], complete: false }])
    expect(await models.refusal(home, 'NAM-65', 'opencode/big-pickle')).toBeUndefined()
    expect(await models.refusal(home, 'NAM-65', null)).toBeUndefined()
    const claude = { ...home, key: 'claude' }
    expect(await models.refusal(claude, 'NAM-65', 'claude-opus-5-5')).toBeUndefined()
  })

  it("lets a complete list's unlisted models through but refuses one it has nowhere", async () => {
    const codex = { key: 'codex-free', agent: 'codex', dir: 'D:/accounts/codex-free' } as AccountHome
    const { models } = catalog([{ models: ['gpt-6-luna'], unlisted: ['gpt-reserve'], complete: true }, { models: ['gpt-6-luna'], unlisted: ['gpt-reserve'], complete: true }])
    expect(await models.refusal(codex, 'ATC-4', 'gpt-reserve')).toBeUndefined()
    expect(await models.refusal(codex, 'ATC-4', 'gpt-6.2-astra')).toMatchObject({ code: 'chain.unknownModel', params: { model: 'gpt-6.2-astra', known: ['gpt-6-luna'] } })
  })

  it('keeps a list for a while and reads it anew once it is old', async () => {
    const { models, asked, now } = catalog([FREE, FREE])
    await models.of(home)
    now.at = 60_000
    await models.of(home)
    expect(asked).toHaveLength(1)
    now.at = 11 * 60_000
    await models.of(home)
    expect(asked).toHaveLength(2)
  })

  it('reads a list over a minute old anew before refusing on it: the account may have signed in to another provider since', async () => {
    const { models, asked, now } = catalog([FREE, { models: [...FREE.models, 'deepseek/deepseek-v4.1'], complete: true }])
    await models.of(home)
    now.at = 60_000
    expect(await models.refusal(home, 'NAM-65', 'deepseek/deepseek-v4.1')).toBeUndefined()
    expect(asked).toHaveLength(2)
  })

  it('reads a list without the model at most once a minute while a paused chain asks on every step (EKR-182)', async () => {
    const { models, asked, now } = catalog([FREE, FREE, FREE])
    for (let at = 0; at < 60_000; at += 7_000) {
      now.at = at
      expect(await models.refusal(home, 'NAM-65', 'deepseek-v4.1')).toMatchObject({ code: 'chain.unknownModel' })
    }
    expect(asked).toHaveLength(1)
    now.at = 63_000
    await models.refusal(home, 'NAM-65', 'deepseek-v4.1')
    expect(asked).toHaveLength(2)
    now.at = 70_000
    await models.refusal(home, 'NAM-65', 'deepseek-v4.1')
    expect(asked).toHaveLength(2)
  })

  it('reads a stale list once, not twice, before refusing on it', async () => {
    const { models, asked, now } = catalog([FREE, FREE])
    await models.of(home)
    now.at = 11 * 60_000
    await models.refusal(home, 'NAM-65', 'deepseek-v4.1')
    expect(asked).toHaveLength(2)
  })

  it('does not hold a launch when the agent does not answer', async () => {
    const { models } = catalog([new Error('opencode: not found')])
    expect(await models.of(home)).toBeNull()
    expect(await models.refusal(home, 'NAM-65', 'deepseek-v4.1')).toBeUndefined()
  })

  it('asks a failed agent again only after a minute', async () => {
    const { models, asked, now } = catalog([new Error('busy'), FREE])
    await models.of(home)
    await models.of(home)
    expect(asked).toHaveLength(1)
    now.at = 61_000
    expect(await models.of(home)).toEqual(FREE)
  })

  it('asks once for callers that come together', async () => {
    const { models, asked } = catalog([FREE])
    await Promise.all([models.of(home), models.of(home)])
    expect(asked).toHaveLength(1)
  })
})
