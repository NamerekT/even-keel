import { useState } from 'react'
import type { AccountView } from '../../../src/account/model.js'
import { linkedNames } from '../../../src/agent/model-links.js'
import type { RunSettings } from '../../../src/sessions/launch.js'
import { isEmptyProfile, NO_PROFILE, overProfile, profileOf, type ProfileFields, type RunProfile } from '../../../src/sessions/profiles.js'
import type { ModelRoute } from '../../../src/sessions/model-view.js'
import type { RunAccount } from '../../../src/sessions/runs.js'
import { copilotFreeNote } from '../../../src/opencode/support.js'
import { accountName, folderLabel } from '../accountName.js'
import { formatMoment } from '../format.js'
import { say, t } from '../i18n/index.js'
import { AgentIcon } from '../layout/accountParts.js'
import { useLive } from '../live/context.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { modelTitle, shortModel } from '../ui/modelLabel.js'
import { RunLabelTag } from '../ui/RunLabelTag.js'
import { Select, type SelectOption } from '../ui/Select.js'
import { launchAccounts } from './launchAccounts.js'
import { accountWith, ownChoice, pickGroups, pickOf, pickValue, type LaunchChoice, type LaunchWait, type PickGroup } from './launchChoice.js'
import { ProfileEditor, type ProfileTarget } from './ProfileEditor.js'
import { providerName } from './settingsRun.js'
import './launch.css'

/** The rows of the list that are no profile: their ids stand where a profile's id does. */
const INHERIT = 'inherit'
const OWN = 'own'
const NEW_OWN = 'new-own'
const CREATE = 'create'

/** The strip under the choice while no session starts on it; nothing while one would. */
export function waitLine(wait: LaunchWait | null, view: AccountView | undefined, now: Date): StripLine | null {
  if (wait === null) return null
  const account = folderLabel(view, wait.account)
  const text = wait.why === 'agent' ? t.launch.wait.agent(providerName(wait.agent), account === '' ? providerName(wait.provider) : account)
    : wait.why === 'account' ? t.launch.wait.account(providerName(wait.provider))
    : wait.why === 'model' ? t.launch.wait.model(account, modelTitle(wait.model))
    : t.launch.wait.limit(account, formatMoment(wait.until, now))
  return { tone: 'warn', text }
}

interface Props {
  id?: string
  className: string
  /** What this level says itself. */
  choice: LaunchChoice
  /** The fields a task keeps for itself in place of a profile. */
  fields?: ProfileFields
  /** What the level above says; `null` — there is none, the choice is whole here. */
  above: RunSettings | null
  /** The row that takes the choice back to the level above: "As the project". */
  inheritLabel?: string
  /** The machines the level's sessions may run on: the accounts only they have are offered too (BTN-2617). */
  machines?: readonly string[]
  /** The profile and the account of this level; both `null` — as the level above. */
  onPick: (choice: LaunchChoice) => void
  /** Fields of its own in place of a profile: only where a level may have them. */
  onOwn?: (fields: ProfileFields, account: RunAccount | null) => void
  line?: StripLine | null
  disabled?: boolean
}

/**
 * The one choice of a launch profile with the account that pays for it (BTN-2104), the same in the shared settings, a
 * project's panel and a task's card: the profiles, each with the accounts that run its model under it. A spent or signed-out
 * account stays pickable and says what the sessions will wait for.
 */
export function LaunchPick({ id, className, choice, fields, above, inheritLabel, machines = [], onPick, onOwn, line = null, disabled = false }: Props) {
  const { state } = useLive()
  const [target, setTarget] = useState<ProfileTarget | null>(null)
  // A profile just saved, until the state brings it: the field must not show it as a deleted one meanwhile.
  const [fresh, setFresh] = useState<RunProfile | null>(null)
  const now = new Date()
  const { view, only } = state === null ? { view: undefined, only: new Map<string, string[]>() } : launchAccounts(state, machines)
  /** The machines of an account no folder of the hub is of, beside its row; `undefined` — the hub's. */
  const onlyOn = ({ provider, key }: RunAccount) => only.get(`${provider}:${key}`)
  const machineNames = (account: RunAccount) => {
    const names = onlyOn(account)
    return names === undefined ? undefined : <span className="select__aside launch-pick__machines" title={names.join(', ')}>{names.join(', ')}</span>
  }
  const kept = state?.config.profiles ?? []
  const profiles = fresh === null || profileOf(kept, fresh.id) !== undefined ? kept : [...kept, fresh]

  const own = fields !== undefined && choice.profile === null && !isEmptyProfile(fields) ? fields : null
  const chosen = choice.profile ?? above?.chosen ?? null
  const account = choice.account ?? (above === null ? null : { provider: above.provider, key: above.accounts[above.provider] ?? '' })
  const inherited = above !== null && choice.profile === null && choice.account === null && own === null
  const names = linkedNames(state?.modelNames, state?.modelLacks)
  const aboveModel = above?.profile ?? null
  const nameOf = (profile: string | null) => (profile === null ? t.launch.noProfile : (profileOf(profiles, profile)?.name ?? t.launch.gone))

  // With no profile above, "no profile" is a choice of its own: the account alone.
  const groups: { id: string | null; group: PickGroup }[] = [
    ...(own === null ? [] : pickGroups([{ ...own, id: OWN, name: t.launch.ownName }], view, aboveModel, now, names)),
    ...pickGroups(profiles, view, aboveModel, now, names),
    ...(above === null || above.chosen === null ? pickGroups([{ ...NO_PROFILE, id: '', name: t.launch.noProfile }], view, aboveModel, now, names) : []),
  ].map((group) => ({ id: group.profile.id === '' ? null : group.profile.id, group }))

  const options: SelectOption[] = [
    ...(above === null || inheritLabel === undefined ? [] : [{ value: INHERIT, label: inheritLabel, aside: nameOf(above.chosen) }]),
    ...groups.flatMap(({ id: profile, group }): SelectOption[] => {
      const look = overProfile(group.profile, NO_PROFILE)
      const head = {
        key: profile ?? '',
        head: (
          <span className="launch-pick__head">
            <span className="launch-pick__name">{group.profile.name}</span>
            <RunLabelTag run={look} />
          </span>
        ),
      }
      const words = [group.profile.name, look.model ?? '', look.model === null ? '' : shortModel(look.model).name, group.agent === null ? '' : providerName(group.agent)].join(' ')
      if (group.rows.length === 0) {
        const agent = group.agent === null ? '' : providerName(group.agent)
        return [{ value: `none:${profile ?? ''}`, label: t.launch.noAccount, unavailable: t.launch.noAccountWhy(agent), keywords: words, group: head }]
      }
      return group.rows.map((row) => ({
        value: pickValue(profile, row.account),
        label: accountName(row.entry, view!.accounts),
        icon: <AgentIcon agent={row.account.provider} />,
        aside: machineNames(row.account),
        keywords: [words, ...(onlyOn(row.account) ?? [])].join(' '),
        group: head,
        ...(row.free ? { unavailable: say(copilotFreeNote()) } : row.out ? { note: t.launch.signedOut } : row.off ? { note: t.account.copilotOff } : row.lacks ? { note: t.launch.editor.routes.none } : row.limit !== null ? { note: t.launch.limitUntil(formatMoment(row.limit, now)) } : {}),
      }))
    }),
    ...(onOwn === undefined ? [] : [{ value: NEW_OWN, label: t.launch.own, always: true }]),
    { value: CREATE, label: t.launch.create, always: true },
  ]

  const value = inherited ? INHERIT : account === null ? '' : pickValue(own === null ? chosen : OWN, account)
  const face = account === null || account.key === ''
    ? { label: above === null && choice.profile === null ? t.launch.notChosen : own === null ? nameOf(chosen) : t.launch.ownName }
    : {
        icon: <AgentIcon agent={account.provider} />,
        label: own === null ? nameOf(chosen) : t.launch.ownName,
        aside: <span className="tag launch-pick__account">{folderLabel(view, account.key)}</span>,
      }

  /** The account a profile goes with when none is named: the one there is while it runs the model, by `routes` where they are known. */
  const accountFor = ({ provider, model }: ProfileFields, routes: readonly ModelRoute[]): RunAccount | null => {
    // A machine's own account has no route of the hub's to judge it by: it stays while the agent does.
    if (account !== null && onlyOn(account) !== undefined && (provider === null || provider === account.provider)) return account
    if (provider !== null && routes.length > 0) return accountWith(routes, account, view, above?.accounts, provider)
    if (provider === null || account?.provider === provider) return account
    if (account !== null && model !== null && names.nameOn({ provider, model }, account) !== null) return account
    const key = above?.accounts[provider] ?? view?.accounts.find((entry) => entry.agent === provider)?.key
    return key === undefined ? null : { provider, key }
  }
  const take = (profile: string | null, taken: RunAccount | null) => {
    const picked = { profile, account: taken }
    onPick(above === null ? picked : ownChoice(picked, above))
  }
  const pick = (picked: string) => {
    if (picked === INHERIT) return onPick({ profile: null, account: null })
    if (picked === CREATE) return setTarget({ kind: 'new', name: '', fields: NO_PROFILE, agent: account?.provider })
    if (picked === NEW_OWN) return setTarget({ kind: 'own', fields: own ?? seed })
    const { profile, account: taken } = pickOf(picked)
    if (profile === OWN && own !== null) onOwn?.(own, above === null ? taken : ownChoice({ profile: above.chosen, account: taken }, above).account)
    else take(profile, taken)
  }
  // "Own setup" starts from what the task runs on now, so one field of it can be changed.
  const seed = overProfile(profileOf(profiles, choice.profile), above?.profile ?? NO_PROFILE)

  return (
    <>
      <FieldStrip line={line} fold wide>
        <Select
          id={id}
          className={className}
          label={id === undefined ? t.launch.choice : undefined}
          value={value}
          options={options}
          face={face}
          search={{ placeholder: t.launch.search, none: t.launch.searchNone }}
          disabled={disabled}
          onChange={pick}
        />
      </FieldStrip>
      {target !== null && (
        <ProfileEditor
          target={target}
          onClose={() => setTarget(null)}
          onSaved={(profile, routes) => {
            setTarget(null)
            setFresh(profile)
            take(profile.id, accountFor(profile, routes))
          }}
          onOwn={(mine, routes) => {
            setTarget(null)
            const taken = accountFor({ ...mine, provider: mine.provider ?? aboveModel?.provider ?? null }, routes)
            onOwn?.(mine, taken === null || above === null ? taken : ownChoice({ profile: above.chosen, account: taken }, above).account)
          }}
        />
      )}
    </>
  )
}
