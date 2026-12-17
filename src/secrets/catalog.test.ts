import { describe, expect, it } from 'vitest'
import { isSecret, secretCatalog } from './catalog.js'

describe('secretCatalog', () => {
  const catalog = secretCatalog()
  const spec = (name: string) => catalog.find((each) => each.name === name)

  it('writes Tally and the page token only into .env', () => {
    expect(spec('TALLY_WRITER_PASSWORD')?.places).toEqual(['env'])
    expect(spec('EVEN_KEEL_TOKEN')?.places).toEqual(['env'])
  })

  it('names each variable\'s readers', () => {
    expect(spec('TALLY_DB_HOST')?.readers).toEqual({ tally: true, page: false })
    expect(spec('EVEN_KEEL_TOKEN')?.readers.page).toBe(true)
  })

  it('has no tracker or CI variable: those are the profiles\', and keeps Tally first, then the state database, the page, then the badge', () => {
    expect(spec('GITHUB_TOKEN')).toBeUndefined()
    expect(spec('HULY_PASSWORD')).toBeUndefined()
    expect(spec('FORGEJO_TOKEN')).toBeUndefined()
    expect(catalog[0]?.name).toBe('TALLY_DB_HOST')
    expect(catalog.at(-3)?.name).toBe('EVEN_KEEL_DB_PASSWORD')
    expect(catalog.at(-2)?.name).toBe('EVEN_KEEL_TOKEN')
    expect(catalog.at(-1)?.name).toBe('EVEN_KEEL_BADGE_SECRET')
  })

  it('hides the password of the state database and nothing else of it', () => {
    const own = catalog.filter(({ name }) => name.startsWith('EVEN_KEEL_DB_'))
    expect(own.map(({ name, secret }) => [name.slice('EVEN_KEEL_DB_'.length), secret])).toEqual([['HOST', false], ['PORT', false], ['NAME', false], ['USER', false], ['PASSWORD', true]])
  })

  it('keeps the badge secret in .env only, hidden, read by no part but the service', () => {
    expect(spec('EVEN_KEEL_BADGE_SECRET')).toEqual({ name: 'EVEN_KEEL_BADGE_SECRET', secret: true, places: ['env'], readers: { tally: false, page: false } })
  })
})

describe('isSecret', () => {
  it('shows an address, a workspace, a login, a port or a model, and hides everything else', () => {
    for (const name of ['HULY_URL', 'HULY_WORKSPACE', 'HULY_EMAIL', 'TALLY_DB_HOST', 'TALLY_DB_PORT', 'TALLY_DB_NAME', 'EVEN_KEEL_DB_USER', 'TALLY_LLM_MODEL']) expect(isSecret(name)).toBe(false)
    for (const name of ['HULY_PASSWORD', 'GITHUB_TOKEN', 'TALLY_LLM_KEY', 'EVEN_KEEL_TOKEN', 'SOME_NEW_VARIABLE']) expect(isSecret(name)).toBe(true)
  })
})
