import { linkedNames } from '../../../src/agent/model-links.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { DEFAULT_PROTECTION } from '../../../src/sessions/protection.js'
import type { EvenKeelState, ProjectForm, SharedForm } from '../../../src/state.js'
import { LANGUAGES } from '../../../src/language.js'
import { profileOf } from '../../../src/sessions/profiles.js'
import { folderLabel } from '../accountName.js'
import { sayAtField, t } from '../i18n/index.js'
import { LeakChoices } from '../leaks/LeakChoices.js'
import { TokensInput } from '../ui/TokensInput.js'
import { tokensShown } from '../ui/tokens.js'
import { checkpointCuts, liveClaudeWindow } from './checkpointCuts.js'
import { KeptSecrets } from './KeptSecrets.js'
import { PackagesButton } from './PackagesButton.js'
import { ProjectStandards } from './ProjectStandards.js'
import { ProtectionSettings } from './ProtectionSettings.js'
import { ProjectRuleFiles } from './RuleFiles.js'
import { useToolsViews } from '../tools/useToolsViews.js'
import { SessionGets } from './SessionGets.js'
import { TrackerPackageButton } from './ToolsLink.js'
import { checkpointOf, CLI_TTL, standardRows, switchOf } from './projectForm.js'
import type { PanelFields } from './projectSettingsFields.js'
import { standardsShown, ttlLabel } from './projectSettingsDraft.js'
import { protectionText } from './protectionDraft.js'
import type { Value } from './settingsDraft.js'
import { Field, FieldHead, fieldId, FieldNote, Section, SHARE_KEYS, shareOf, ShareStrip, sharesOf, sharesText, SwitchField, wholeOf } from './settingsParts.js'
import { TagList } from './TagList.js'
import { tagsOf } from './tagRows.js'
import { SectionLabel } from '../ui/blocks.js'
import { providerKeys, providerMap, providerName } from './settingsRun.js'
import { LaunchPick, waitLine } from './LaunchPick.js'
import { launchAccounts, projectMachinesOf } from './launchAccounts.js'
import { launchSettings, variedLevels, waitOf } from './launchChoice.js'

/** The two waits of unattended mode (BTN-2462): the field, the flag of the project's own value, the least minutes. */
const QUIET_FIELDS = [
  { key: 'quietMinutes', flag: 'ownQuiet', from: 1 },
  { key: 'wakeMinutes', flag: 'ownWake', from: 0 },
] as const

/** The "Sessions" tab of the project settings panel: the project's packages, the launch, the waits of unattended mode, the prompt, the rules files, the standards, protection and context. */
export function ProjectSessionsTab({
  fields,
  project,
  form,
  state,
  shared,
}: {
  fields: PanelFields
  project: string
  form: ProjectForm
  state: EvenKeelState | null
  shared: SharedForm
}) {
  const { draft, text, on, edit, editAll, editInherited, marks, errorOf, notes, pick, inheritedSwitch, lines, ownEdit, ownInherit, flagNote, number } = fields
  const tools = useToolsViews([project], state?.trimTools ?? false).get(project)
  const sharedCheckpoint = shared.stats.checkpointTokens === null ? '' : String(shared.stats.checkpointTokens)
  const sharedShares = sharesText(shared.stats.checkpointShares)
  // The shares turned own or shared: one undo in the group's head; while they stay own, each share has its own.
  const sharesTurned = on('ownShares') !== draft.base.ownShares
  const handoffsOff = !(switchOf(text('contextHandoffs')) ?? shared.contextHandoffs)
  // The profile and the account are one field over their keys of the draft; an account of its own comes with its agent.
  const launchKeys = ['profile', 'provider', ...providerKeys('accounts')]
  const profiles = state?.config.profiles ?? []
  const machines = state === null ? [] : projectMachinesOf(state, project)
  // The project's account may be one only a machine of its list has (BTN-2617).
  const view = state === null ? undefined : launchAccounts(state, machines).view
  const above = {...launchSettings(profiles, shared), ...variedLevels(state?.runLevels, null) }
  const ownAgent = text('provider')
  const agent = ownAgent || shared.provider
  const own = { provider: ownAgent || null, profile: text('profile') || null, accounts: providerMap('accounts', draft.edit) }
  const launchError = launchKeys.map(errorOf).find((error) => error !== null) ?? null
  const nameOf = (id: string | null) => (id === null ? t.launch.noProfile : (profileOf(profiles, id)?.name ?? t.launch.gone))
  const sharedLaunch = `${nameOf(shared.profile)}, ${folderLabel(view, shared.accounts[shared.provider] ?? '')}`
  const launchShown = (value: Value, key: string) =>
    value === '' ? t.settings.asShared(sharedLaunch) : key === 'provider' ? providerName(String(value)) : key === 'profile' ? nameOf(String(value)) : folderLabel(view, String(value))
  const cleared = launchKeys.map((key): [string, Value] => [key, ''])
  const now = new Date()
  // The threshold in force under each share (EKR-206): Claude's compaction comes by the launch profile's window, or by
  // the largest of the project's live sessions where the profile names none.
  const run = launchSettings(profiles, shared, own)
  const claudeWindow = run.profile.window ?? (state === null ? null : liveClaudeWindow(state.sessions, state.tasks, (each) => each === project))
  const pinned = (on('ownCheckpoint') ? text('checkpointTokens') : sharedCheckpoint).trim() !== ''
  const cuts = checkpointCuts(handoffsOff || pinned || run.provider !== CLAUDE ? null : claudeWindow, sharesOf(on('ownShares') ? draft.edit : sharedShares))

  return (
    <>
      {state !== null && <PackagesButton project={project} packages={state.packages} />}
      <Section title={t.launch.title}>
        <Field
          className={marks.box(launchKeys)}
          label={t.launch.choice}
          hint={t.launch.choiceProjectHint}
          htmlFor={fieldId('profile')}
          inherit={{ own: launchKeys.some((key) => text(key) !== ''), shared: sharedLaunch, onReset: () => editAll(cleared) }}
          mark={marks.note(launchKeys, launchShown)}
          control={
            <LaunchPick
              id={fieldId('profile')}
              className="settings__text"
              above={above}
              machines={machines}
              inheritLabel={t.launch.asShared}
              choice={{ profile: own.profile, account: ownAgent === '' ? null : { provider: ownAgent, key: own.accounts[ownAgent] ?? shared.accounts[ownAgent] ?? '' } }}
              onPick={({ profile, account }) =>
                editAll([...cleared, ['profile', profile ?? ''], ...(account === null ? [] : ([['provider', account.provider], [`accounts.${account.provider}`, account.key]] as [string, Value][]))])
              }
              line={launchError === null ? waitLine(waitOf(undefined, launchSettings(profiles, shared, own), view, now, linkedNames(state?.modelNames, state?.modelLacks)), view, now) : { tone: 'error', text: sayAtField(launchError) }}
            />
          }
        />
        <SwitchField
          className={marks.box('continueCutOff')}
          label={t.settings.continueCutOff}
          hint={t.settings.continueCutOffHint}
          checked={on('continueCutOff')}
          mark={marks.note('continueCutOff')}
          onChange={(checked) => edit('continueCutOff', checked)}
        >
          {notes('continueCutOff')}
        </SwitchField>
      </Section>
      <Section title={t.status.unattended}>
        {QUIET_FIELDS.map(({ key, flag, from }) => {
          const sharedMinutes = String(shared[key])
          return (
            <Field
              key={key}
              className={marks.box([flag, key])}
              label={t.settings[key]}
              hint={t.settings[`${key}Hint`]}
              htmlFor={fieldId(key)}
              width="number"
              inherit={ownInherit(flag, { [key]: sharedMinutes }, sharedMinutes)}
              mark={flagNote(flag, [key])}
              control={number(key, on(flag) ? text(key) : sharedMinutes, on(flag) && wholeOf(text(key), from) === undefined, (value) => ownEdit(flag, { [key]: sharedMinutes })(key, value))}
              error={errorOf(key)}
            />
          )
        })}
      </Section>
      <Section title={t.settings.sections.prompt}>
        {pick(
          'brief',
          t.settings.brief,
          t.settings.briefHint,
          [
            { value: '', label: t.settings.briefAuto },
            { value: 'true', label: t.settings.on },
            { value: 'false', label: t.settings.off },
          ],
          undefined,
          state !== null && (
            <div className="settings__line-extra">
              <TrackerPackageButton project={project} packages={state.packages} />
            </div>
          ),
        )}
        {lines('prompt', t.settings.prompt, t.settings.promptHint, t.settings.promptPlaceholder, 5, false)}
        {lines('beforeStart', t.settings.beforeStart, t.settings.beforeStartHint, t.settings.beforeStartPlaceholder, 4)}
        {pick(
          'promptLanguage',
          t.shared.promptLanguage,
          t.settings.promptLanguageHint,
          LANGUAGES.map((language) => ({ value: language, label: t.shared.languages[language] })),
          { value: shared.promptLanguage, label: t.shared.languages[shared.promptLanguage] },
        )}
      </Section>
      <ProjectRuleFiles project={project} loaded={tools} plain={!form.git} />
      <Section title={t.settings.standards.title} hint={t.settings.standards.hint}>
        <ProjectStandards
          className={marks.box('standards')}
          loaded={tools}
          branch={form.git ? text('branch').trim() || form.branch : null}
          value={text('standards')}
          onChange={(value) => edit('standards', value)}
          mark={marks.note('standards', standardsShown)}
        >
          {notes('standards')}
        </ProjectStandards>
      </Section>
      <Section title={t.settings.gets.title} hint={(form.git ? t.settings.gets.hint : t.settings.gets.hintPlain)(providerName(agent))}>
        <SessionGets
          loaded={tools}
          plain={!form.git}
          project={project}
          agent={agent}
          prompts={{ shared: (shared.prompt ?? '').trim() !== '', project: text('prompt').trim() !== '' }}
          packages={state?.packages ?? null}
          ruleFiles={state?.config.projects[project]?.ruleFiles}
          standards={standardRows(text('standards')).map((row) => row.doc).filter((doc) => doc !== '')}
        />
      </Section>
      {(state?.leakChoices?.[project] ?? []).some((choice) => choice.choice !== 'off') && (
        <Section title={t.leaks.choices.title} hint={t.leaks.choices.hint}>
          <LeakChoices project={project} choices={state!.leakChoices![project]!} />
        </Section>
      )}
      {(state?.keptSecrets?.[project]?.length ?? 0) > 0 && (
        <Section title={t.session.chat.secret.kept.title} hint={t.session.chat.secret.kept.hint}>
          <KeptSecrets project={project} secrets={state!.keptSecrets![project]!} />
        </Section>
      )}
      <Section title={t.settings.browser.title} hint={t.settings.browser.hint(shared.browserAskForeign)}>
        {(['own', 'allowed'] as const).map((list) => {
          const key = list === 'own' ? 'browserOwn' : 'browserAllowed'
          // Without the question the list changes nothing: it stays as saved, and shows only when the config refuses it.
          if (list === 'allowed' && !shared.browserAskForeign && errorOf(key) === null) return null
          return (
            <div key={key} className={marks.box(key)}>
              <FieldHead label={t.settings.browser[list]} hint={t.settings.browser[`${list}Hint`]} count={tagsOf(text(key)).length} mark={marks.note(key)} />
              <TagList field={key} label={t.settings.browser[list]} value={text(key)} add={t.settings.browser.add} empty={t.settings.browser[`${list}Empty`]} mono invalid={errorOf(key) !== null} onChange={(value) => edit(key, value)} />
              {notes(key)}
            </div>
          )
        })}
      </Section>
      <ProtectionSettings value={text('protection')} shared={shared.protection ?? DEFAULT_PROTECTION} onChange={value => editInherited('protection', value, protectionText(shared.protection ?? DEFAULT_PROTECTION))} error={errorOf('protection')} mark={marks.note('protection')} />
      <Section title={t.settings.sections.context}>
        {inheritedSwitch('contextHandoffs', t.shared.contextHandoffs, t.shared.contextHandoffsHint, shared.contextHandoffs)}
        <div className="settings__nested">
          <Field
            className={marks.box(['ownCheckpoint', 'checkpointTokens'])}
            width="tokens"
            label={t.shared.checkpointTokens}
            hint={t.shared.checkpointTokensHint}
            htmlFor={fieldId('checkpointTokens')}
            inherit={ownInherit('ownCheckpoint', { checkpointTokens: sharedCheckpoint }, tokensShown(sharedCheckpoint) || t.shared.checkpointTokensPlaceholder, handoffsOff)}
            mark={flagNote('ownCheckpoint', ['checkpointTokens'], (value) => ((value as string).trim() === '' ? t.shared.checkpointTokensPlaceholder : tokensShown(value as string)))}
            control={
              <TokensInput
                id={fieldId('checkpointTokens')}
                value={on('ownCheckpoint') ? text('checkpointTokens') : sharedCheckpoint}
                invalid={on('ownCheckpoint') && checkpointOf(text('checkpointTokens')) === undefined}
                placeholder={t.shared.checkpointTokensPlaceholder}
                disabled={handoffsOff}
                onChange={(value) => ownEdit('ownCheckpoint', { checkpointTokens: sharedCheckpoint })('checkpointTokens', value)}
              />
            }
            error={errorOf('stats.checkpointTokens')}
          />
          <div className={marks.box('ownShares')}>
            <FieldHead
              label={t.shared.checkpointShares}
              hint={t.shared.checkpointSharesHint}
              inherit={ownInherit('ownShares', sharedShares, SHARE_KEYS.map((key) => sharedShares[key]).join(' / '), handoffsOff)}
              mark={sharesTurned ? flagNote('ownShares', SHARE_KEYS) : null}
            />
            <div className="settings__row">
              {SHARE_KEYS.map((key) => (
                <div key={key} className={marks.box(key)}>
                  <FieldHead label={t.shared[key]} htmlFor={fieldId(key)} mark={sharesTurned ? null : marks.note(key)} />
                  <ShareStrip cut={cuts[key]}>
                    {number(key, on('ownShares') ? text(key) : sharedShares[key], on('ownShares') && shareOf(text(key)) === undefined, (value) => ownEdit('ownShares', sharedShares)(key, value), {
                      disabled: handoffsOff,
                    })}
                  </ShareStrip>
                </div>
              ))}
            </div>
            <FieldNote error={errorOf('checkpointShares')} />
          </div>
        </div>
        <SectionLabel>{t.shared.claude}</SectionLabel>
        {pick(
          'cacheTtl',
          t.shared.cacheTtl,
          t.shared.cacheTtlHint,
          [
            { value: CLI_TTL, label: t.shared.cacheTtlAuto },
            { value: '5m', label: t.shared.cacheTtl5m },
            { value: '1h', label: t.shared.cacheTtl1h },
          ],
          { value: shared.cacheTtl ?? CLI_TTL, label: ttlLabel(shared.cacheTtl) },
        )}
      </Section>
    </>
  )
}
