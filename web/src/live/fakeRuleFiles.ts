import { mergeRuleSwitches, ruleKey, rulePatched, type RuleFile, type RuleFileMap, type RuleFilePatch, type RuleRef } from '../../../src/projects/ruleFiles.js'
import type { EvenKeelState, ProjectForm } from '../../../src/state.js'

/** The files of `~/.claude/rules`; `?tools=empty` — none. */
export const fakeSharedRules = (mode: string | null): RuleFile[] =>
  mode === 'empty'
    ? []
    : [
        { file: 'comments.md', paths: ['*.{ts,tsx}'] },
        { file: 'language.md', paths: [] },
        { file: 'testing/end-to-end-scenarios-and-fixtures.md', paths: ['src/e2e/**/*.test.ts', 'test/fixtures/**', 'packages/*/integration/scenarios/**/*.{spec,test}.{ts,tsx}'] },
      ]

/** The shared switches: `comments.md` is strict. */
export const FAKE_SHARED_SWITCHES: RuleFileMap = { 'user:comments.md': { strict: true, except: ['**/*.test.ts'] } }

/** A project's own switches and what it ends up with. */
export const fakeRuled = (own: RuleFileMap, shared: RuleFileMap = FAKE_SHARED_SWITCHES): Pick<ProjectForm, 'ruleFiles' | 'ownRuleFiles'> => ({
  ruleFiles: mergeRuleSwitches(shared, own),
  ownRuleFiles: own,
})

/** A switch of a rules file in `dev:fake`; `null` — another command. */
export function fakeRuleFilesCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'rules/set') return null
  const { config } = state
  const project = body.project as string | null
  const rule = { place: body.place, file: body.file } as RuleRef
  const changed = (level: RuleFileMap): RuleFileMap => {
    const { [ruleKey(rule)]: own, ...rest } = level
    const next = rulePatched(own, body.switches as RuleFilePatch, rule, project)
    return next === undefined ? rest : { ...rest, [ruleKey(rule)]: next }
  }
  const shared = project === null ? changed(config.shared.ruleFiles ?? {}) : (config.shared.ruleFiles ?? {})
  const projects = Object.fromEntries(
    Object.entries(config.projects).map(([id, form]) => [id, { ...form, ...fakeRuled(id === project ? changed(form.ownRuleFiles ?? {}) : (form.ownRuleFiles ?? {}), shared) }]),
  )
  return { ...state, config: { ...config, shared: { ...config.shared, ruleFiles: shared }, projects } }
}
