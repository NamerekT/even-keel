import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { OpenCodeCli } from './cli.js'

const roots: string[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

/** Node runs this stand-in for the "run" subcommand: silent until the test writes `go`, as during a plugin install. */
it('waits out the dependency install of a first turn, which writes nothing for minutes', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'opencode-slow-'))
  roots.push(cwd)
  writeFileSync(join(cwd, 'run'), `
    const fs = require('node:fs')
    fs.readFileSync(0, 'utf8')
    fs.writeFileSync('started', '')
    const wait = setInterval(() => {
      if (!fs.existsSync('go')) return
      clearInterval(wait)
      console.log(JSON.stringify({ type: 'step_start', sessionID: 'ses_1' }))
    }, 100)
  `)
  const cli = new OpenCodeCli(() => process.execPath, 1000, () => process.env, new TurnRegistry(cwd), undefined, { of: async () => 1 })
  const home = { key: 'example', dir: cwd, agent: 'opencode' as const, global: false }
  vi.useFakeTimers({ toFake: ['Date'] })

  const launch = cli.launch(home, { name: 'ABC-1', cwd, model: 'example/model', prompt: 'go' })
  launch.catch(() => {})
  await vi.waitFor(() => expect(existsSync(join(cwd, 'started'))).toBe(true), { timeout: 10_000 })
  // An empty npm cache made the install take 136 s on a slow machine (BTN-2872); a loaded one takes longer.
  vi.setSystemTime(Date.now() + 240_000)
  await delay(1_500)
  writeFileSync(join(cwd, 'go'), '')

  expect(await launch).toBe('ses_1')
}, 40_000)
