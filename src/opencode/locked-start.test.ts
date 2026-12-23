import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { NoticeError } from '../notice/notice.js'
import { OpenCodeCli } from './cli.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

/**
 * Node runs this stand-in for the "run" subcommand. Its first `locked` starts exit at once as OpenCode 1.19.5 did when
 * another process held a fresh folder's `opencode.db` (EKR-160); later ones answer.
 */
function setup(locked: number) {
  const cwd = mkdtempSync(join(tmpdir(), 'opencode-locked-'))
  roots.push(cwd)
  writeFileSync(join(cwd, 'run'), `
    const fs = require('node:fs')
    fs.readFileSync(0, 'utf8')
    const starts = fs.existsSync('starts') ? Number(fs.readFileSync('starts', 'utf8')) + 1 : 1
    fs.writeFileSync('starts', String(starts))
    if (starts <= ${locked}) {
      process.stderr.write('\\u001b[91m\\u001b[1mError: \\u001b[0mUnexpected error\\n\\ndatabase is locked\\n')
      process.exit(1)
    }
    console.log(JSON.stringify({ type: 'step_start', sessionID: 'ses_' + starts }))
  `)
  const cli = new OpenCodeCli(() => process.execPath, 1000, () => process.env, new TurnRegistry(cwd), undefined, { of: async () => 1 })
  const home = { key: 'example', dir: cwd, agent: 'opencode' as const, global: false }
  const start = { name: 'ABC-1', cwd, model: 'example/model', prompt: 'go' }
  const starts = () => (existsSync(join(cwd, 'starts')) ? Number(readFileSync(join(cwd, 'starts'), 'utf8')) : 0)
  return { cli, home, start, starts }
}

it('starts a turn again once when the first start died on a locked database', async () => {
  const { cli, home, start, starts } = setup(1)
  expect(await cli.launch(home, start)).toBe('ses_2')
  expect(starts()).toBe(2)
}, 40_000)

it('fails the launch with the locked database when the second start dies on it too', async () => {
  const { cli, home, start, starts } = setup(2)
  const error = await cli.launch(home, start).catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(NoticeError)
  expect((error as NoticeError).notice).toMatchObject({ code: 'opencode.startFailed' })
  expect((error as NoticeError).notice.detail).toContain('database is locked')
  expect(starts()).toBe(2)
}, 40_000)

it('repeats a resume whose start died on a locked database', async () => {
  const { cli, home, start, starts } = setup(0)
  const id = await cli.launch(home, start)
  writeFileSync(join(home.dir, 'starts'), '-1')
  writeFileSync(join(home.dir, 'run'), `
    const fs = require('node:fs')
    fs.readFileSync(0, 'utf8')
    const starts = Number(fs.readFileSync('starts', 'utf8')) + 1
    fs.writeFileSync('starts', String(starts))
    if (starts === 0) {
      process.stderr.write('Error: Unexpected error\\n\\ndatabase is locked\\n')
      process.exit(1)
    }
    console.log(JSON.stringify({ type: 'step_start', sessionID: '${id}' }))
  `)
  expect(await cli.resume(home, id, start)).toBe(id)
  expect(starts()).toBe(1)
}, 40_000)

it('does not start again a turn that failed for another reason', async () => {
  const { cli, home, start, starts } = setup(0)
  writeFileSync(join(home.dir, 'run'), `
    const fs = require('node:fs')
    fs.readFileSync(0, 'utf8')
    fs.writeFileSync('starts', String((fs.existsSync('starts') ? Number(fs.readFileSync('starts', 'utf8')) : 0) + 1))
    process.stderr.write('Error: Unexpected server error\\n')
    process.exit(1)
  `)
  await expect(cli.launch(home, start)).rejects.toBeInstanceOf(NoticeError)
  expect(starts()).toBe(1)
}, 40_000)
