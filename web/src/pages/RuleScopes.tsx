import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { TrackerIcon } from '../ui/icons.js'
import { Select } from '../ui/Select.js'
import { profileGroup } from './ProfileRules.js'
import { Field, UnsavedDot } from './settingsParts.js'

type Profile = EvenKeelState['profiles']['profiles'][number]

/** The pick between the shared rules and each tracker profile's: a list, not tabs, since a workspace with a dozen tracker profiles does not fit a strip. */
export function RuleScopes({ ruled, value, dirty, onOpen }: { ruled: readonly Profile[]; value: string; dirty: boolean; onOpen: (tab: string) => void }) {
  return (
    <Field
      className="settings__field"
      label={t.shared.ruleScopes}
      htmlFor="rule-scope"
      width="select"
      control={
        <Select
          id="rule-scope"
          className="settings__text"
          value={value}
          options={[
            { value: 'rules', label: t.shared.allTrackers, aside: dirty ? <UnsavedDot /> : undefined },
            ...ruled.map((profile) => ({
              value: profileGroup(profile.id),
              label: profile.name,
              icon: <TrackerIcon kind={profile.kind} />,
              aside: Object.keys(profile.rules).length + Object.keys(profile.moves).length > 0 ? <span className="select__aside">{t.shared.ownRules}</span> : undefined,
            })),
          ]}
          onChange={onOpen}
        />
      }
    />
  )
}
