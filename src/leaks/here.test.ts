import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sharedMemory } from '../account/share.js'
import { runGit } from '../git/run.js'
import { projectDirName } from '../sessions/paths.js'
import { hooksOf, readLeaksHere, type HerePlaces } from './here.js'

const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}`).join('\n') + '\n'

// Each test spawns several git processes; under a full `npm test` that is past vitest's default 5 s (BTN-1172).
describe('readLeaksHere', { timeout: 30_000 }, () => {
  let root: string
  let repo: string
  let globalDir: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'leaks-here-'))
    repo = join(root, 'repo')
    globalDir = join(root, 'home', '.claude')
    mkdirSync(join(repo, '.claude'), { recursive: true })
    mkdirSync(globalDir, { recursive: true })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const git = async (...args: string[]) => {
    const result = await runGit(repo, args)
    if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed (${result.code}): ${result.out}`)
  }
  const write = (file: string, text: string) => {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, text)
  }
  const places = (plain = false): HerePlaces => ({ repo, branch: 'trunk', git: runGit, globalDir, homes: [globalDir], plain, fileLines: 800 })

  it('reads the instruction files, hooks and long code files of the branch, not the edits of the checkout', async () => {
    await git('init', '-q', '-b', 'trunk')
    write(join(repo, 'CLAUDE.md'), '# Rules\nshort\n## Long part\n' + 'x'.repeat(300))
    write(join(repo, '.claude/settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard.js' }] }] } }))
    write(join(repo, 'src/big.ts'), lines(900))
    write(join(repo, 'src/small.ts'), lines(100))
    write(join(repo, 'src/gen.ts'), lines(2000))
    write(join(repo, 'docs/long.md'), lines(5000))
    write(join(repo, '.gitattributes'), 'src/gen.ts linguist-generated\n')
    await git('add', '-A')
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'files')
    write(join(repo, 'CLAUDE.md'), 'uncommitted')
    write(join(globalDir, 'CLAUDE.md'), 'user rules')
    write(join(globalDir, 'settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }))
    write(join(sharedMemory(globalDir, repo), 'MEMORY.md'), '- a memory\n')

    const here = await readLeaksHere(places())
    expect(here.instructions.map(({ kind, name, bytes }) => ({ kind, name, bytes }))).toEqual([
      { kind: 'user', name: 'CLAUDE.md', bytes: 10 },
      { kind: 'project', name: 'CLAUDE.md', bytes: 327 },
      { kind: 'memory', name: 'MEMORY.md', bytes: 11 },
    ])
    expect(here.instructions[1]!.sections[0]!.title).toBe('Long part')
    expect(here.hooks).toEqual([
      { level: 'user', event: 'UserPromptSubmit', matcher: null, command: 'echo hi' },
      { level: 'project', event: 'PreToolUse', matcher: 'Bash', command: 'node guard.js' },
    ])
    expect(here.bigFiles).toEqual([{ path: 'src/big.ts', lines: 900 }])
    expect(here.start).toBeNull()
  })

  it('reads the folder itself in a project without git', async () => {
    write(join(repo, 'AGENTS.md'), 'agents')
    write(join(repo, 'app/main.py'), lines(1000))
    const here = await readLeaksHere(places(true))
    expect(here.instructions).toMatchObject([{ kind: 'project', name: 'AGENTS.md', bytes: 6 }])
    expect(here.bigFiles).toEqual([{ path: 'app/main.py', lines: 1000 }])
  })

  it("breaks down the newest session's start", async () => {
    const folder = join(globalDir, 'projects', projectDirName(repo))
    const session = (id: string, at: string, tokens: number) =>
      [
        { type: 'user', sessionId: id, timestamp: at },
        { type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['x'.repeat(400)], tools: [] } },
        { type: 'assistant', message: { usage: { input_tokens: tokens } } },
      ]
        .map((entry) => JSON.stringify(entry))
        .join('\n')
    write(join(folder, 'old.jsonl'), session('old', '2026-12-01T10:00:00.000Z', 5000))
    write(join(folder, 'new.jsonl'), session('new', '2026-12-07T10:00:00.000Z', 7000))
    // A run of `claude` from a task worktree's .temp is no session of the project (BTN-2725).
    const probe = join(globalDir, 'projects', projectDirName(join(repo, '.claude', 'worktrees', 'abc-1', '.temp', 'probe')))
    write(join(probe, 'probe.jsonl'), session('probe', '2026-12-08T10:00:00.000Z', 9000))
    const here = await readLeaksHere(places(true))
    expect(here.start).toMatchObject({ sessionId: 'new', tokens: 7000, parts: [{ kind: 'system', tokens: 100 }, { kind: 'other', tokens: 6900 }] })
  })
})

describe('hooksOf', () => {
  it('takes each command of each group, a matcher of every tool as none', () => {
    const settings = { hooks: { PostToolUse: [{ matcher: '*', hooks: [{ command: 'a' }, { command: 'b', args: ['--x'] }] }], Stop: 'odd' } }
    expect(hooksOf(settings, 'user')).toEqual([
      { level: 'user', event: 'PostToolUse', matcher: null, command: 'a' },
      { level: 'user', event: 'PostToolUse', matcher: null, command: 'b --x' },
    ])
  })
})
