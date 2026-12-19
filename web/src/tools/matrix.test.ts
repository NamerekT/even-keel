import { describe, expect, it } from 'vitest'
import type { SettingRow, ToolsView } from '../../../src/tools/model.js'
import { filterRows, hiddenSkills, localDeny, problemCount, problemsOf, scopeMarks, settingMatrix, sharedProblems, tone, usedScopes } from './matrix.js'

function row(kind: SettingRow['kind'], name: string, values: SettingRow['values'], session = values.chain ?? values.project ?? values.user ?? null): SettingRow {
  return { kind, name, values, session }
}

function view(project: string, settings: SettingRow[], more: Partial<ToolsView> = {}): ToolsView {
  return { project, repo: `D:\\work\\${project}`, trim: true, settings, accounts: [], received: null, rules: null, docs: null, ruleFiles: { user: [], project: null }, ...more }
}

describe('settingMatrix', () => {
  it('puts the rows of every project side by side, missing ones as null', () => {
    const a = view('A', [row('plugin', 'huly', { project: 'on' }), row('plugin', 'design', { user: 'off' })])
    const b = view('B', [row('plugin', 'huly', { project: 'off' })])
    const rows = settingMatrix([a, b], ['plugin'])
    expect(rows.map((each) => each.name)).toEqual(['design', 'huly'])
    expect(rows[0]!.cells).toEqual([a.settings[1], null])
    expect(rows[1]!.cells).toEqual([a.settings[0], b.settings[0]])
  })

  it('keeps only the asked kinds, in kind order', () => {
    const a = view('A', [row('mode', 'defaultMode', { chain: 'auto' }), row('sync', 'syncClaudeAiSkills', { chain: 'off' }), row('skill', 'loop', { chain: 'user-invocable-only' })])
    expect(settingMatrix([a], ['sync', 'mode']).map((each) => each.name)).toEqual(['syncClaudeAiSkills', 'defaultMode'])
  })
})

describe('filterRows', () => {
  const a = view('A', [row('plugin', 'huly', { project: 'on' }), row('plugin', 'design', { user: 'off' }), row('plugin', 'playwright', { user: 'on' })])
  const b = view('B', [row('plugin', 'huly', { project: 'on' }), row('plugin', 'design', { user: 'on' })])
  const rows = settingMatrix([a, b], ['plugin'])

  it('keeps only the rows that differ between projects', () => {
    expect(filterRows(rows, { query: '', onlyDiff: true }).map((each) => each.name)).toEqual(['design', 'playwright'])
  })

  it('finds by name, ignoring case', () => {
    expect(filterRows(rows, { query: 'PLAY', onlyDiff: false }).map((each) => each.name)).toEqual(['playwright'])
  })

  it('counts a row that does not reach the session apart from a missing one', () => {
    const lost = settingMatrix([view('A', [row('permission', 'Bash(x)', { local: 'allow' })]), view('B', [])], ['permission'])
    expect(filterRows(lost, { query: '', onlyDiff: true })).toHaveLength(1)
  })
})

describe('scopeMarks', () => {
  it('marks the scope that wins, the same, the overridden and the unread one', () => {
    const marks = scopeMarks(row('plugin', 'playwright', { user: 'on', project: 'off', local: 'on', chain: 'off' }))
    expect(marks).toEqual([
      { scope: 'user', value: 'on', effect: 'overridden' },
      { scope: 'project', value: 'off', effect: 'same' },
      { scope: 'local', value: 'on', effect: 'unread' },
      { scope: 'chain', value: 'off', effect: 'wins' },
    ])
  })

  it('reads the local scope of a project without git: its sessions run in the folder itself', () => {
    const marks = scopeMarks(row('plugin', 'playwright', { user: 'on', project: 'off', local: 'on' }, 'on'), true)
    expect(marks).toEqual([
      { scope: 'user', value: 'on', effect: 'same' },
      { scope: 'project', value: 'off', effect: 'overridden' },
      { scope: 'local', value: 'on', effect: 'wins' },
    ])
  })

  it('lets the strictest Codex rule win wherever it is set', () => {
    expect(scopeMarks(row('codex', 'git push', { user: 'deny', project: 'allow' }, 'deny'))).toEqual([
      { scope: 'user', value: 'deny', effect: 'wins' },
      { scope: 'project', value: 'allow', effect: 'overridden' },
    ])
  })

  it('has no winner for a row that does not reach the session', () => {
    expect(scopeMarks(row('permission', 'Bash(x)', { local: 'allow' }))).toEqual([{ scope: 'local', value: 'allow', effect: 'unread' }])
  })
})

describe('usedScopes', () => {
  it('lists the scopes any cell of the rows has a value in, in the fixed order', () => {
    const a = view('A', [row('permission', 'Bash(x)', { local: 'allow' }), row('permission', 'Agent', { user: 'deny' })])
    const b = view('B', [row('permission', 'Bash(x)', { project: 'allow' })])
    expect(usedScopes(settingMatrix([a, b], ['permission']))).toEqual(['user', 'project', 'local'])
  })

  it('is empty without rows', () => {
    expect(usedScopes([])).toEqual([])
  })
})

describe('problemsOf', () => {
  it('collects what does not reach the session, claude.ai skills and broken servers', () => {
    const lost = row('permission', 'Bash(x)', { local: 'allow' })
    const found = problemsOf(
      view('A', [row('plugin', 'huly', { project: 'on' }), lost], {
        received: {
          sessionId: null,
          cwd: null,
          at: null,
          version: null,
          mode: null,
          listingChars: 0,
          tools: [],
          skills: [
            { name: 'coding', source: 'user' },
            { name: 'anthropic-skills:pdf', source: 'claudeai' },
          ],
          mcp: [
            { name: 'huly', tools: 90, failed: false },
            { name: 'forgejo', tools: 0, failed: true },
          ],
        },
      }),
    )
    expect(found).toEqual({ localDeny: [], unreached: [lost], claudeai: ['anthropic-skills:pdf'], mcpFailed: ['forgejo'], settingsIgnored: [], settingsUncommitted: [], settingsEdited: [] })
    expect(problemCount(found)).toBe(3)
  })

  it.each([
    ['ignored', 'settingsIgnored'],
    ['uncommitted', 'settingsUncommitted'],
    ['edited', 'settingsEdited'],
  ] as const)("names the main checkout's settings.json the sessions do not get when it is %s", (drift, kind) => {
    const found = problemsOf(view('A', [], { settingsDrift: drift }))
    expect(found[kind]).toEqual(['.claude/settings.json'])
    expect(problemCount(found)).toBe(1)
  })

  it('names a deny or an ask only settings.local.json has apart from the rest that does not reach the session', () => {
    const denied = row('permission', 'Bash(git push *)', { local: 'deny' })
    const asked = row('permission', 'Bash(npm publish *)', { local: 'ask' })
    const allowed = row('permission', 'Bash(x)', { local: 'allow' })
    const reached = row('permission', 'Agent', { user: 'deny', local: 'deny' })
    const found = problemsOf(view('A', [denied, asked, allowed, reached]))
    expect(found.localDeny).toEqual([denied, asked])
    expect(found.unreached).toEqual([allowed])
    expect(problemCount(found)).toBe(3)
    expect(localDeny(denied)).toBe(true)
    expect(localDeny(reached)).toBe(false)
  })

  it('finds nothing in a clean view without a session', () => {
    expect(problemCount(problemsOf(view('A', [row('plugin', 'huly', { project: 'on' })])))).toBe(0)
  })
})

describe('sharedProblems', () => {
  it('lists each problem once with the projects that have it', () => {
    const lost = (value: string) => row('permission', 'Bash(x)', { local: value })
    const a = view('A', [lost('allow')])
    const b = view('B', [lost('allow')])
    const c = view('C', [row('plugin', 'huly', { project: 'on' })])
    expect(sharedProblems([a, b, c])).toEqual([{ kind: 'unreached', name: 'Bash(x)', projects: ['A', 'B'], row: a.settings[0] }])
  })

  it("puts the settings.json drift after the settings' problems, once per kind", () => {
    const views = [view('A', [], { settingsDrift: 'ignored' }), view('B', [], { settingsDrift: 'ignored' }), view('C', [], { settingsDrift: 'edited' })]
    expect(sharedProblems(views)).toEqual([
      { kind: 'settingsIgnored', name: '.claude/settings.json', projects: ['A', 'B'], row: null },
      { kind: 'settingsEdited', name: '.claude/settings.json', projects: ['C'], row: null },
    ])
  })
})

describe('hiddenSkills', () => {
  it('counts each skill hidden by Even Keel once across projects', () => {
    const hidden = { chain: 'user-invocable-only' }
    const a = view('A', [row('skill', 'loop', hidden), row('skill', 'init', hidden), row('skill', 'dataviz', { chain: 'on' })])
    const b = view('B', [row('skill', 'loop', hidden), row('skill', 'schedule', hidden)])
    expect(hiddenSkills([a, b])).toBe(3)
  })
})

describe('tone', () => {
  it('colors a value by what it does to the session', () => {
    expect([tone('on'), tone('allow'), tone('off'), tone('deny'), tone('user-invocable-only'), tone('ask'), tone(null), tone('auto')]).toEqual([
      'on',
      'on',
      'off',
      'off',
      'hidden',
      'ask',
      'lost',
      'plain',
    ])
  })
})
