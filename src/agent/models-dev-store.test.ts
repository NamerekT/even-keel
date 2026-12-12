import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MODELS_DEV_BODY } from './models-dev.fixture.js'
import { ModelsDevStore } from './models-dev-store.js'

const DAY = 24 * 60 * 60_000
const OPUS = { provider: 'copilot', model: 'claude-opus-5.5' }

let dir: string
let file: string
let now: number
let asked: number
let answer: () => Promise<unknown>
let copies: string[]
let lines: string[]
let changes: number

const store = () =>
  new ModelsDevStore({
    file,
    download: () => {
      asked++
      return answer()
    },
    copies: async () => copies,
    now: () => now,
    log: (line) => void lines.push(line),
    onChange: () => void changes++,
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'models-dev-'))
  file = join(dir, 'models-dev.json')
  now = Date.parse('2026-12-12T09:00:00Z')
  asked = changes = 0
  answer = async () => MODELS_DEV_BODY
  copies = []
  lines = []
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('ModelsDevStore', () => {
  it('downloads the catalogue once a day and keeps it over a restart', async () => {
    const first = store()
    expect(first.current.find(OPUS)).toBeUndefined()
    await first.refresh()
    expect(first.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    expect(changes).toBe(1)
    await first.refresh()
    const second = store()
    expect(second.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    await second.refresh()
    expect(asked).toBe(1)
    now += DAY
    await second.refresh()
    expect(asked).toBe(2)
  })

  it('keeps what it has when the site does not answer, and asks again in an hour', async () => {
    await store().refresh()
    now += DAY
    answer = () => Promise.reject(new Error('offline'))
    const later = store()
    await later.refresh()
    await later.refresh()
    expect(asked).toBe(2)
    expect(lines).toEqual(['models.dev: the catalogue was not downloaded: offline'])
    expect(later.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    now += 60 * 60_000
    await later.refresh()
    expect(asked).toBe(3)
  })

  it('takes OpenCode’s copy while nothing was ever downloaded', async () => {
    answer = async () => ({ message: 'not the catalogue' })
    copies = ['', 'not json', JSON.stringify(MODELS_DEV_BODY)]
    const fresh = store()
    await fresh.refresh()
    expect(fresh.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    expect(lines).toEqual(['models.dev: the catalogue was not downloaded: no models in the answer'])
  })

  it('starts anew from a file it cannot read', async () => {
    writeFileSync(file, '{"version":0,"models":[1]}')
    const fresh = store()
    expect(fresh.current.models).toEqual([])
    await fresh.refresh()
    expect(JSON.parse(readFileSync(file, 'utf8')).at).toBe(now)
  })
})
