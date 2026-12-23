import type { EvenKeelState } from '../../../src/state.js'
import { DEFAULT_HIDDEN_SKILLS } from '../../../src/tools/settings.js'
import { t } from '../i18n/index.js'
import { useToolsViews } from '../tools/useToolsViews.js'
import { TagList } from './TagList.js'

/** Offers the skills recent sessions of every project had, besides those already hidden. */
export function HiddenSkills({ state, value, invalid, onChange }: { state: EvenKeelState; value: string; invalid: boolean; onChange: (value: string) => void }) {
  const loaded = useToolsViews(state.projects, state.trimTools)
  const known = [...loaded.values()].flatMap((each) =>
    each.state !== 'ready' || each.view === null
      ? []
      : [
          ...(each.view.received?.skills.filter((skill) => skill.source !== 'claudeai').map((skill) => skill.name) ?? []),
          ...each.view.settings.filter((row) => row.kind === 'skill').map((row) => row.name),
        ],
  )
  const suggest = [...new Set(known)].sort((a, b) => a.localeCompare(b))
  const reading = state.projects.some((project) => (loaded.get(project)?.state ?? 'loading') === 'loading')
  return <TagList field="hiddenSkills" label={t.shared.hiddenSkills} value={value} add={t.shared.hiddenSkillsAdd} empty={t.shared.none} factory={DEFAULT_HIDDEN_SKILLS} suggest={suggest} reading={reading} mono invalid={invalid} onChange={onChange} />
}
