import { describe, expect, it } from 'vitest'
import { NoticeError } from '../notice/notice.js'
import { fakeTask as task } from '../tracker/fixture.js'
import type { RunProfile } from './profiles.js'
import { effortOf, patchedRun, profileText, sameRun, taskRun, taskRunOf, TaskRuns, type StoredRun } from './runs.js'

const codeOf = (run: () => unknown): string | undefined => {
  try {
    run()
  } catch (error) {
    return error instanceof NoticeError ? error.notice.code : String(error)
  }
  return undefined
}

describe('taskRunOf', () => {
  it('normalizes the provider and the effort and keeps the model as written', () => {
    expect(taskRunOf({ provider: ' Claude ', model: ' Opus[1m] ', effort: 'HIGH' }, [])).toEqual(taskRun({ provider: 'claude', model: 'Opus[1m]', effort: 'high' }))
    expect(taskRunOf({ provider: 'codex' }, [])).toEqual(taskRun({ provider: 'codex', model: null, effort: null }))
    expect(taskRunOf({ effort: 'low' }, [])).toEqual(taskRun({ provider: null, model: null, effort: 'low' }))
  })

  it('nothing set is no run', () => {
    expect(taskRunOf({}, [])).toBeNull()
    expect(taskRunOf({ provider: '', model: null, effort: ' ' }, [])).toBeNull()
  })

  it('refuses an unknown provider, a model without a provider and an effort the provider does not take', () => {
    expect(codeOf(() => taskRunOf({ provider: 'gemini' }, []))).toBe('run.unknownProvider')
    expect(codeOf(() => taskRunOf({ model: 'opus' }, []))).toBe('run.modelWithoutProvider')
    expect(codeOf(() => taskRunOf({ provider: 'claude', effort: 'minimal' }, []))).toBe('run.unknownEffort')
    expect(codeOf(() => taskRunOf({ provider: 'opencode', effort: 'extreme' }, []))).toBe('run.unknownEffort')
    expect(codeOf(() => taskRunOf({ effort: 'extreme' }, []))).toBe('run.unknownEffort')
    expect(codeOf(() => taskRunOf({ provider: 7 }, []))).toBe('request.required')
  })

  it('keeps the machines the task is pinned to, each once, and a pin alone is a run (BTN-1623)', () => {
    expect(taskRunOf({ machines: [' m-pc ', 'm-server', 'm-pc'] }, [])).toEqual(taskRun({ provider: null, model: null, effort: null, machines: ['m-pc', 'm-server'] }))
    // An empty list is the task's own "any machine", over its component's (BTN-2512).
    expect(taskRunOf({ machines: [] }, [])).toEqual(taskRun({ machines: [] }))
    expect(taskRunOf({ machines: ['os:windows'] }, [])).toEqual(taskRun({ machines: ['os:windows'] }))
    expect(codeOf(() => taskRunOf({ machines: ['os:beos'] }, []))).toBe('request.required')
    expect(taskRunOf({ machines: ['', ' '] }, [])).toBeNull()
    expect(taskRunOf({ machines: null }, [])).toBeNull()
    expect(codeOf(() => taskRunOf({ machines: 'm-pc' }, []))).toBe('request.required')
    expect(codeOf(() => taskRunOf({ machines: [7] }, []))).toBe('request.required')
  })
})

describe('patchedRun', () => {
  const current = taskRun({ provider: 'claude', model: 'opus', effort: 'high' })

  it('changes the fields named and keeps the rest', () => {
    expect(patchedRun(current, { effort: 'max' }, [])).toEqual({ ...current, effort: 'max' })
    expect(patchedRun(current, { model: null }, [])).toEqual({ ...current, model: null })
    expect(patchedRun(undefined, { effort: 'low' }, [])).toEqual(taskRun({ effort: 'low' }))
  })

  it('a new provider drops the model the change does not name; the same one, however written, keeps it', () => {
    expect(patchedRun({ ...current, effort: null }, { provider: 'codex' }, [])).toEqual(taskRun({ provider: 'codex' }))
    expect(patchedRun(current, { provider: 'codex', model: 'gpt-example', effort: null }, [])).toEqual(taskRun({ provider: 'codex', model: 'gpt-example' }))
    expect(patchedRun(current, { provider: ' Claude ' }, [])).toEqual(current)
  })

  it('checks the result as a whole and gives no run when nothing is left', () => {
    expect(codeOf(() => patchedRun({ ...current, effort: 'max' }, { provider: 'codex' }, []))).toBe('run.unknownEffort')
    expect(codeOf(() => patchedRun(current, { provider: null, model: 'opus' }, []))).toBe('run.modelWithoutProvider')
    expect(patchedRun(current, { provider: null }, [])).toEqual(taskRun({ effort: 'high' }))
    expect(patchedRun(current, { provider: null, model: null, effort: null }, [])).toBeNull()
  })

  it('pins and unpins machines, keeping them through a change of the other fields (BTN-1623)', () => {
    const pinned = patchedRun(current, { machines: ['m-pc'] }, [])
    expect(pinned).toEqual({ ...current, machines: ['m-pc'] })
    expect(patchedRun(pinned!, { provider: 'codex', effort: null }, [])).toEqual(taskRun({ provider: 'codex', machines: ['m-pc'] }))
    expect(patchedRun(pinned!, { machines: null }, [])).toEqual(current)
    expect(patchedRun(taskRun({ machines: ['m-pc'] }), { machines: null }, [])).toBeNull()
    expect(patchedRun(taskRun({ machines: ['m-pc'] }), { machines: [] }, [])).toEqual(taskRun({ machines: [] }))
  })

  const profile: RunProfile = { id: 'long', name: 'Long', provider: 'claude', model: 'opus', effort: 'high', window: 400_000, prompt: 'Be brief.' }

  it('names a profile over the fields, and only a profile there is', () => {
    expect(patchedRun(current, { profile: 'long' }, [profile])).toEqual(taskRun({ profile: 'long' }))
    expect(codeOf(() => patchedRun(current, { profile: 'gone' }, [profile]))).toBe('profile.unknown')
  })

  it('makes an unnamed copy of the named profile when a field changes', () => {
    const { id: _id, name: _name, ...fields } = profile
    expect(patchedRun(taskRun({ profile: 'long' }), { effort: 'max' }, [profile])).toEqual(taskRun({ ...fields, effort: 'max' }))
  })

  it('keeps the profile when only the account changes', () => {
    const account = { provider: 'claude', key: 'work' }
    expect(patchedRun(taskRun({ profile: 'long' }), { account }, [profile])).toEqual(taskRun({ profile: 'long', account }))
  })
})

describe('sameRun', () => {
  it('compares field by field, no run being every field empty', () => {
    const run = taskRun({ provider: 'claude', model: null, effort: null })
    expect(sameRun(run, { ...run })).toBe(true)
    expect(sameRun(run, { ...run, effort: 'high' })).toBe(false)
    expect(sameRun(undefined, null)).toBe(true)
    expect(sameRun(undefined, run)).toBe(false)
  })

  it('compares the machines as a set, an empty list being a choice of its own (BTN-1623, BTN-2512)', () => {
    const run = taskRun({ provider: null, model: null, effort: null })
    expect(sameRun({ ...run, machines: ['a', 'b'] }, { ...run, machines: ['b', 'a'] })).toBe(true)
    expect(sameRun({ ...run, machines: [] }, run)).toBe(false)
    expect(sameRun({ ...run, machines: ['a'] }, run)).toBe(false)
  })
})

describe('effortOf', () => {
  it('gives the effort only to a provider that takes the level', () => {
    expect(effortOf('max', 'claude')).toBe('max')
    expect(effortOf('max', 'codex')).toBeNull()
    expect(effortOf('max', 'copilot')).toBe('max')
    expect(effortOf('none', 'claude')).toBeNull()
    expect(effortOf('none', 'opencode')).toBe('none')
    expect(effortOf(null, 'claude')).toBeNull()
  })
})

describe('profileText', () => {
  it('names what is set', () => {
    expect(profileText({ provider: 'claude', model: 'opus', effort: 'high' })).toBe('Claude | opus · high')
    expect(profileText({ provider: 'codex', model: null, effort: null })).toBe('Codex')
    expect(profileText({ provider: null, model: null, effort: 'low' })).toBe('low')
  })
})

describe('TaskRuns', () => {
  const store = () => {
    const calls: string[] = []
    return {
      calls,
      save: (run: StoredRun) => calls.push(`save ${run.task} ${run.provider}|${run.model}|${run.effort}`),
      drop: (_project: string, id: string) => calls.push(`drop ${id}`),
      imported: (project: string) => calls.push(`imported ${project}`),
    }
  }

  it('keeps a run by project and task and writes each change behind', () => {
    const kept = store()
    const runs = new TaskRuns([{ project: 'p1', task: 'ABC-1', ...taskRun({ provider: 'claude', model: 'opus', effort: null }) }], [], kept)
    expect(runs.of('p1', 'ABC-1')).toEqual(taskRun({ provider: 'claude', model: 'opus', effort: null }))
    expect(runs.of('p2', 'ABC-1')).toBeUndefined()
    runs.set('p2', 'ABC-1', taskRun({ provider: 'codex', model: null, effort: 'high' }))
    runs.set('p1', 'ABC-1', null)
    runs.set('p1', 'ABC-9', null)
    expect(runs.ofProject('p1')).toEqual({})
    expect(runs.ofProject('p2')).toEqual({ 'ABC-1': taskRun({ provider: 'codex', model: null, effort: 'high' }) })
    expect(kept.calls).toEqual(['save ABC-1 codex|null|high', 'drop ABC-1'])
  })

  it('keeps the machines of a run and moves them with its task (BTN-1623)', () => {
    const runs = new TaskRuns([{ project: 'p1', task: 'ABC-1', ...taskRun({ provider: null, model: null, effort: null, machines: ['m-pc'] }) }])
    expect(runs.of('p1', 'ABC-1')).toEqual(taskRun({ provider: null, model: null, effort: null, machines: ['m-pc'] }))
    runs.rename('p1', new Map([['ABC-1', 'GH-1']]))
    expect(runs.ofProject('p1')).toEqual({ 'GH-1': taskRun({ provider: null, model: null, effort: null, machines: ['m-pc'] }) })
  })

  it("moves the project's runs to their tasks' new ids, leaving other projects and unnamed tasks (BTN-1074)", () => {
    const kept = store()
    const runs = new TaskRuns(
      [
        { project: 'p1', task: 'ABC-1', ...taskRun({ provider: 'claude', model: 'opus', effort: 'high' }) },
        { project: 'p1', task: 'ABC-2', ...taskRun({ provider: 'codex', model: null, effort: null }) },
        { project: 'p2', task: 'ABC-1', ...taskRun({ provider: 'codex', model: null, effort: 'low' }) },
      ],
      [],
      kept,
    )
    runs.rename('p1', new Map([['ABC-1', 'GH-7']]))
    expect(runs.ofProject('p1')).toEqual({ 'GH-7': taskRun({ provider: 'claude', model: 'opus', effort: 'high' }), 'ABC-2': taskRun({ provider: 'codex', model: null, effort: null }) })
    expect(runs.of('p2', 'ABC-1')).toEqual(taskRun({ provider: 'codex', model: null, effort: 'low' }))
    expect(kept.calls).toEqual(['drop ABC-1', 'save GH-7 claude|opus|high'])
  })

  it('keeps each run when a new id is another task\'s old one (BTN-1294)', () => {
    const run = (effort: 'low' | 'high') => taskRun({ provider: 'claude', model: 'opus', effort })
    const runs = new TaskRuns([{ project: 'p1', task: 'GH-5', ...run('low') }, { project: 'p1', task: 'GH-12', ...run('high') }])
    runs.rename('p1', new Map([['GH-5', 'GH-12'], ['GH-12', 'GH-20']]))
    expect(runs.ofProject('p1')).toEqual({ 'GH-12': run('low'), 'GH-20': run('high') })
  })

  it('moves the run label of each open task of a marked project into a run, once', () => {
    const kept = store()
    const runs = new TaskRuns([{ project: 'p1', task: 'ABC-4', ...taskRun({ provider: 'codex', model: null, effort: 'low' }) }], ['p1'], kept)
    const done = { name: 'Done', category: 'Won' as const }
    const tasks = [
      task('ABC-1', { labels: ['Claude | opus', 'bug'] }),
      task('ABC-2', { labels: ['Codex'] }),
      task('ABC-3', { labels: ['Claude | opus', 'Codex'] }),
      task('ABC-4', { labels: ['Claude | sonnet'] }),
      task('ABC-5', { labels: ['Claude | haiku'], status: done }),
      task('ABC-6', { labels: ['bug'] }),
    ]
    expect(runs.importLabels('p1', new Map([['p1', tasks]]), ['p1'])).toEqual(['ABC-1', 'ABC-2'])
    expect(runs.ofProject('p1')).toEqual({
      'ABC-1': taskRun({ provider: 'claude', model: 'opus', effort: null }),
      'ABC-2': taskRun({ provider: 'codex', model: null, effort: null }),
      'ABC-4': taskRun({ provider: 'codex', model: null, effort: 'low' }),
    })
    expect(kept.calls).toEqual(['save ABC-1 claude|opus|null', 'save ABC-2 codex|null|null', 'imported p1'])
    expect(runs.importLabels('p1', new Map([['p1', [task('ABC-7', { labels: ['Codex'] })]]]), ['p1'])).toEqual([])
    expect(runs.of('p1', 'ABC-7')).toBeUndefined()
  })

  it('moves the labels of a project with two readers as each answers and marks it once both have, in either order', () => {
    for (const [first, second] of [['p1', 'feed'], ['feed', 'p1']] as const) {
      const kept = store()
      const runs = new TaskRuns([], ['p1'], kept)
      const lists = { p1: [task('ABC-1', { labels: ['Codex'] })], feed: [task('GH-1', { labels: ['Claude | opus'] })] }
      const readers = ['p1', 'feed']
      const moved = runs.importLabels('p1', new Map([[first, lists[first]]]), readers)
      expect(moved).toEqual([lists[first][0]!.id])
      expect(runs.importLabels('p1', new Map([[first, lists[first]]]), readers)).toEqual([])
      expect(kept.calls).not.toContain('imported p1')
      runs.set('p1', lists[first][0]!.id, null)
      const both = new Map([[first, lists[first]], [second, lists[second]]])
      expect(runs.importLabels('p1', both, readers)).toEqual([lists[second][0]!.id])
      expect(runs.of('p1', lists[first][0]!.id)).toBeUndefined()
      expect(kept.calls.filter((call) => call === 'imported p1')).toHaveLength(1)
      expect(kept.calls.at(-1)).toBe('imported p1')
      expect(runs.importLabels('p1', both, readers)).toEqual([])
    }
  })

  it('a label that says what the project says is no run, and the project is still marked (BTN-2104)', () => {
    const kept = store()
    const runs = new TaskRuns([], ['p1'], kept)
    expect(runs.importLabels('p1', new Map([['p1', [task('ABC-1', { labels: ['Codex'] })]]]), ['p1'], () => null)).toEqual([])
    expect(runs.ofProject('p1')).toEqual({})
    expect(kept.calls).toEqual(['imported p1'])
  })

  it('names the tasks on a profile, of every project (BTN-2104)', () => {
    const runs = new TaskRuns([
      { project: 'p1', task: 'ABC-1', ...taskRun({ profile: 'long' }) },
      { project: 'p1', task: 'ABC-2', ...taskRun({ provider: 'claude' }) },
      { project: 'p2', task: 'XYZ-1', ...taskRun({ profile: 'long', machines: ['m-pc'] }) },
    ])
    expect(runs.onProfile('long')).toEqual([{ project: 'p1', task: 'ABC-1' }, { project: 'p2', task: 'XYZ-1' }])
    expect(runs.onProfile('short')).toEqual([])
  })

  it('moves nothing for a project that did not read run labels', () => {
    const kept = store()
    const runs = new TaskRuns([], ['p1'], kept)
    expect(runs.importLabels('p2', new Map([['p2', [task('ABC-1', { labels: ['Codex'] })]]]), ['p2'])).toEqual([])
    expect(kept.calls).toEqual([])
  })
})
