import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { NoticeError } from '../notice/notice.js'
import { OpenCodeCli } from './cli.js'
import { claudeRules } from './rules-v2.js'

vi.mock('./rules-v2.js', async (original) => ({ ...await original<typeof import('./rules-v2.js')>(), claudeRules: vi.fn() }))

const roots: string[] = []
const pids: number[] = []

afterEach(() => {
  for (const pid of pids.splice(0)) try { process.kill(pid) } catch { /* already gone */ }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

/**
 * Node runs this stand-in for the "run" subcommand of OpenCode 2. `behave` has the turn's plugins as `owed` (the load
 * marks by name), `mark(names)` to write marks, `say(event)` for the output and `stay()` to live on.
 */
function setup(behave: string, of: () => Promise<number> = async () => 2) {
  const cwd = mkdtempSync(join(tmpdir(), 'opencode-marks-'))
  roots.push(cwd)
  writeFileSync(join(cwd, 'run'), `
    const fs = require('node:fs')
    const path = require('node:path')
    fs.readFileSync(0, 'utf8')
    const marks = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).plugin.map((entry) => entry[1].loaded)
    const owed = marks.map((mark) => path.basename(mark))
    fs.writeFileSync('started.json', JSON.stringify({ pid: process.pid, args: process.argv.slice(2), owed, folder: path.dirname(marks[0]) }))
    const mark = (names) => { for (const file of marks) if (names.includes(path.basename(file))) fs.writeFileSync(file, '') }
    const say = (event) => console.log(JSON.stringify({ sessionID: 'ses_1', ...event }))
    const stay = () => setTimeout(() => {}, 60_000)
    ${behave}
  `)
  const cli = new OpenCodeCli(() => process.execPath, 1000, () => process.env, new TurnRegistry(cwd), undefined, { of })
  const home = { key: 'example', dir: cwd, agent: 'opencode' as const, global: false }
  const start = { name: 'ABC-1', cwd, model: 'example/model', prompt: 'go' }
  const started = () => {
    const file = join(cwd, 'started.json')
    if (!existsSync(file)) return undefined
    const read = JSON.parse(readFileSync(file, 'utf8')) as { pid: number; args: string[]; owed: string[]; folder: string }
    pids.push(read.pid)
    return read
  }
  return { cwd, cli, home, start, started }
}

const noticeOf = async (turn: Promise<unknown>) => {
  const error = await turn.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(NoticeError)
  return (error as NoticeError).notice
}
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

it("takes a turn once every plugin has left its mark, a new session's and a resume's, and removes the marks", async () => {
  const { cwd, cli, home, start, started } = setup(`
    say({ type: 'session' })
    setTimeout(() => { fs.appendFileSync('marked', 'x'); mark(owed); say({ type: 'step_start' }) }, 400)
  `)
  const marked = () => readFileSync(join(cwd, 'marked'), 'utf8').length
  const hard = { ...start, effort: 'high' as const }
  expect(await cli.launch(home, hard)).toBe('ses_1')
  expect(marked()).toBe(1)
  expect(started()!.owed).toEqual(['user-env', 'protection'])
  expect(started()!.args).toEqual(expect.arrayContaining(['-m', 'example/model#high', '--standalone']))
  expect(existsSync(started()!.folder)).toBe(false)
  expect(await cli.resume(home, 'ses_1', hard)).toBe('ses_1')
  expect(marked()).toBe(2)
  expect(started()!.args).toEqual(expect.arrayContaining(['-m', 'example/model#high', '-s', 'ses_1', '--standalone']))
}, 40_000)

it("names the worktree's rules and turns OpenCode's own search off only where it would find others", async () => {
  const { cwd, cli, home, start } = setup(`
    fs.writeFileSync('given.json', JSON.stringify({ off: process.env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT ?? null, instructions: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).instructions ?? null }))
    mark(owed); say({ type: 'step_start' })
  `)
  const given = () => JSON.parse(readFileSync(join(cwd, 'given.json'), 'utf8')) as unknown
  await cli.launch(home, start)
  expect(given()).toEqual({ off: null, instructions: null })
  vi.mocked(claudeRules).mockReturnValueOnce(['/work/demo/CLAUDE.md'])
  await cli.launch(home, start)
  expect(given()).toEqual({ off: '1', instructions: ['/work/demo/CLAUDE.md'] })
}, 40_000)

it('kills a turn whose model began without a plugin and names the plugin', async () => {
  const { cli, home, start, started } = setup(`mark(['user-env']); say({ type: 'step_start' }); stay()`)
  expect(await noticeOf(cli.launch(home, start))).toMatchObject({ code: 'opencode.pluginsNotLoaded', params: { task: 'ABC-1', plugins: ['protection'] } })
  const { pid, folder } = started()!
  await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false)
  expect(existsSync(folder)).toBe(false)
}, 40_000)

it('fails a turn that ended after a step without a plugin', async () => {
  const { cli, home, start } = setup(`say({ type: 'step_start' }); say({ type: 'step_finish', part: { reason: 'stop' } })`)
  expect(await noticeOf(cli.launch(home, start))).toMatchObject({ code: 'opencode.pluginsNotLoaded', params: { plugins: ['user-env', 'protection'] } })
}, 40_000)

it('takes a turn that ended on an error before its first step, whose own error is the reason to show', async () => {
  const { cli, home, start } = setup(`say({ type: 'error', error: { name: 'UnknownError' } })`)
  expect(await cli.launch(home, start)).toBe('ses_1')
}, 40_000)

it('does not start a session whose package has plugins only for 1.x', async () => {
  const { cwd, cli, home, start, started } = setup('')
  mkdirSync(join(cwd, 'old', 'opencode'), { recursive: true })
  writeFileSync(join(cwd, 'old', 'opencode', 'old.mjs'), '')
  const plugins = [{ dir: join(cwd, 'old'), name: 'old', marketplace: 'ek-old', marketplaceFile: '', servers: [] }]
  expect(await noticeOf(cli.launch(home, { ...start, plugins }))).toMatchObject({ code: 'opencode.pluginsOutdated', params: { task: 'ABC-1', plugins: ['old'] } })
  expect(started()).toBeUndefined()
}, 40_000)

it('does not start a session while the version of the binary is unreadable', async () => {
  const { cli, home, start, started } = setup('', () => Promise.reject(new Error('opencode --version gave no version: ')))
  expect(await noticeOf(cli.launch(home, start))).toMatchObject({ code: 'opencode.startFailed', detail: 'opencode --version gave no version: ' })
  expect(started()).toBeUndefined()
}, 40_000)
