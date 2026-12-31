import { useEffect, useRef, type ReactNode } from 'react'
import { useDraftKeys } from '../hotkeys/draftKeys.js'
import { ProtectionSettings } from './ProtectionSettings.js'
import { Link, useSearchParams } from 'react-router'
import { machinePath } from '../machineColor.js'
import { severalMachines } from '../machineView.js'
import { linkedNames } from '../../../src/agent/model-links.js'
import { EXECUTION_MODES } from '../../../src/agent/providers.js'
import { CliSourceChoice } from '../layout/CliSource.js'
import type { CliSource } from '../layout/cliLock.js'
import { cliText } from '../layout/cliText.js'
import { DEFAULT_RISKY, isRisky } from '../../../src/browser/risky.js'
import { DEFAULT_RULES } from '../../../src/chain/rules.js'
import { CI_KINDS, type CiKind } from '../../../src/ci/model.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { LANGUAGES } from '../../../src/language.js'
import type { EvenKeelState } from '../../../src/state.js'
import { profileOf } from '../../../src/sessions/profiles.js'
import { folderLabel } from '../accountName.js'
import { offeredProviders } from '../accounts.js'
import { examplePaths } from '../examplePaths.js'
import { say, sayAtField, t } from '../i18n/index.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { Select } from '../ui/Select.js'
import { checkpointCuts, liveClaudeWindow } from './checkpointCuts.js'
import { changed, edited, reverted, sent, type Value } from './settingsDraft.js'
import {
  ErrorStrip,
  Field,
  FieldHead,
  FieldNote,
  fieldId,
  HelpTip,
  marksOf,
  minutesOf,
  rulesOf,
  SAVE_LANDING_MS,
  SaveBar,
  Section,
  SHARE_KEYS,
  shareOf,
  ShareStrip,
  sharesOf,
  shown,
  SwitchField,
  unplaced,
  useFieldErrors,
  wholeOf,
  type RuleKey,
} from './settingsParts.js'
import { Segmented } from '../stats/common.js'
import { SectionLabel } from '../ui/blocks.js'
import { ThemeSwitch } from '../ui/ThemeSwitch.js'
import { TokensInput } from '../ui/TokensInput.js'
import { countFrom, tokensShown } from '../ui/tokens.js'
import { knownStatuses, originsAt } from './ruleRows.js'
import { SharedRuleFiles } from './RuleFiles.js'
import { MilestoneFields, RuleForm, ruleText } from './RuleForm.js'
import { lineOf, linesText, pairOf, ruleChoicesOf, rowsOf } from './settingsRows.js'
import { providerMap, providerName } from './settingsRun.js'
import { GROUPS, keysOf, SECTIONS, type GroupId } from './sharedGroups.js'
import { SHARED_ICONS } from './settingsIcons.js'
import { HiddenSkills } from './HiddenSkills.js'
import { RiskSwitch } from './RiskSwitch.js'
import { RuleScopes } from './RuleScopes.js'
import { ProviderCards } from './ProviderCards.js'
import { HubAddressField } from './HubAddressField.js'
import { LaunchPick, waitLine } from './LaunchPick.js'
import { launchSettings, waitOf } from './launchChoice.js'
import { LaunchProfiles } from './LaunchProfiles.js'
import { profileGroup, ProfileRules } from './ProfileRules.js'
import { profileAddOf } from './pullFix.js'
import { openTab, SHARED_SCOPE, useDraft, useTab } from './settingsStore.js'
import { RowsTable } from './settingsTable.js'
import { invalidPending, TableDraft, validateTables } from './settingsTableDraft.js'
import { SettingsNav } from './SettingsNav.js'
import { SettingsProfiles } from './SettingsProfiles.js'
import { ClassifierSettings } from './SettingsSecrets.js'
import { browserOnly, savedOf } from './dictationForm.js'
import { DictationSettings } from './DictationSettings.js'
import { DictationWords } from './DictationWords.js'
import { DownloadsFolderField } from './DownloadsFolderField.js'
import { PasskeysField } from './PasskeysField.js'
import { SignInSettings } from './SignInSettings.js'
import { TallySettings } from './TallyChoice.js'
import { TagList } from './TagList.js'
import { tagsOf } from './tagRows.js'
import { StateDbSettings } from './StateDbSettings.js'
import { NoticeSettings } from './NoticeSettings.js'
import { BackupStatus } from './BackupStatus.js'
import { PackageCatalog } from '../tools/PackageCatalog.js'
import { PACKAGE_PARAM } from '../tools/packageGroups.js'
import { noticeTexts } from '../i18n/notice-choices.js'
import { notifyTexts } from '../i18n/notify-texts.js'
import { NotifySettings } from './NotifySettings.js'
import { useVocabularies, VocabularyReading } from './useVocabularies.js'
import { amountOf, formOf, same, valuesOf } from './sharedSettingsForm.js'
import { useOpenAddMachine } from '../layout/AddMachineDialog.js'
import { useTopOnSwitch } from '../ui/useTopOnSwitch.js'
import { poolShown } from './ProjectMachinesTab.js'
import './settings.css'

const SCOPE = SHARED_SCOPE
/** Of the button words, before "N more". */
const WORDS_SHOWN = 16

export function SharedSettings({ state }: { state: EvenKeelState }) {
  const { config, configError } = state
  const { send, sending, failure } = useCommand()
  const modes = useCommand()
  // The two switches that write at once, keyed by their command.
  const toggles = useOptimistic<boolean>({ 'chain/unattended': state.unattended, 'chain/trim': state.trimTools }, (command, on) => modes.send(command, { on }))
  const modeSwitch = (command: 'chain/unattended' | 'chain/trim', saved: boolean) => ({
    checked: toggles.shown(command, saved),
    busy: toggles.busy(command),
    onChange: (on: boolean) => toggles.set(command, on),
  })
  const saved = valuesOf(config.shared)
  const [current, setDraft] = useDraft(SCOPE, saved, same)
  const landing = useLanding(JSON.stringify(saved), SAVE_LANDING_MS)
  const draft = current!
  const [tab, setOpen] = useTab<string>(SCOPE, 'chain')
  const openAddMachine = useOpenAddMachine()
  // A tracker profile's rules are a tab of the rules group (BTN-66), one per profile; a removed profile's tab falls back to the shared rules.
  const ruled = state.profiles.profiles.filter((profile) => state.profiles.kinds.some((kind) => kind.kind === profile.kind && kind.tracker))
  const ruledOpen = ruled.find((profile) => profileGroup(profile.id) === tab)
  // The profiles were on the "Access" tab (`secrets`) until BTN-355: a link or a kept tab of it lands on their new one.
  const open: GroupId = GROUPS.some((group) => group.id === tab)
    ? (tab as GroupId)
    : tab === 'secrets'
      ? 'trackers'
      : tab.startsWith(profileGroup(''))
        ? 'rules'
        : 'chain'
  const bodyRef = useRef<HTMLDivElement>(null)
  useTopOnSwitch(bodyRef, open)
  const [params] = useSearchParams()
  const addsProfile = profileAddOf(params) !== null
  const asksPackage = params.has(PACKAGE_PARAM)
  // A link asking for a profile (PR mode, EKR-7) or a package lands on the tab it opens in.
  useEffect(() => {
    if (addsProfile) openTab(SCOPE, 'trackers')
    else if (asksPackage) openTab(SCOPE, 'packages')
  }, [addsProfile, asksPackage])
  const { vocabularies, reading } = useVocabularies(state.projects)
  const chain = rulesOf(draft.edit as Record<RuleKey, Value>)
  const choices = ruleChoicesOf(state.tasks, vocabularies)
  const dirty = (id: GroupId) => changed(draft, keysOf(id), same).length > 0
  const outgoing = sent(draft, keysOf(open))
  const next = formOf(outgoing.form)
  const base = formOf(outgoing.base)
  const errorOf = useFieldErrors(null, [failure, configError], config)
  const leftover = unplaced(null, failure, config)
  const text = (key: string) => draft.edit[key] as string
  // OpenCode 1 anywhere shows its card, account or not: "Move to OpenCode 2" stands there (BTN-2730).
  const offered = offeredProviders(state.account, [text('provider'), ...(state.openCodeMoves?.length ? ['opencode'] : [])])
  // In a container Codex's `sandbox` runs without its own sandbox: the container is it (EKR-165).
  const modeLabel = (mode: string) => (mode === 'sandbox' && state.updates.blocked === 'container' ? t.shared.sandboxContainer : (t.shared.modes[mode] ?? mode))
  const titleOf = (id: GroupId) => t.shared[id]
  const hintOf: Partial<Record<GroupId, string>> = { ci: t.shared.ciNote, dictation: t.dictation.hint, notices: noticeTexts().hint, notify: notifyTexts().hint }
  const groupTitle = (id: GroupId) => (
    <h2 id="settings-group" className="settings-page__group">
      {titleOf(id)}
      {hintOf[id] !== undefined && <HelpTip text={hintOf[id]} align="start" />}
    </h2>
  )

  const edit = (key: string, value: Value) => setDraft(edited(draft, key, value))
  const editAll = (changes: [string, Value][]) => setDraft(changes.reduce((each, [key, value]) => edited(each, key, value), draft))
  const revert = (keys: readonly string[]) => setDraft(reverted(draft, saved, keys))
  const marks = marksOf(draft, saved, same, revert)
  const save = () =>
    landing.land(async () => next !== undefined && base !== undefined && (await send('settings', { ...next, base } as unknown as Record<string, unknown>)))
  const canSave = !sending && !landing.on && (next !== undefined || keysOf(open).some((key) => draft.adding?.[key] !== undefined))
  // Held by the shared draft's form only: a profile's rules in its place are a form of their own.
  const formRef = useRef<HTMLFormElement>(null)
  useDraftKeys(formRef, { canSave: canSave && dirty(open), save: () => formRef.current?.requestSubmit(), parts: [{ scope: SCOPE, keys: keysOf(open) }] })
  const numberInput = (key: string, invalid: boolean, extra: { placeholder?: string; disabled?: boolean } = {}) => (
    <input
      id={fieldId(key)}
      className="settings__text settings__number"
      inputMode="numeric"
      autoComplete="off"
      value={text(key)}
      placeholder={extra.placeholder}
      disabled={extra.disabled}
      aria-invalid={invalid}
      onChange={(event) => edit(key, event.target.value)}
    />
  )
  const tokensInput = (key: string, invalid: boolean, extra: { placeholder?: string; disabled?: boolean } = {}) => (
    <TokensInput id={fieldId(key)} value={text(key)} invalid={invalid} placeholder={extra.placeholder} disabled={extra.disabled} onChange={(value) => edit(key, value)} />
  )
  const tokensNote = (key: string, empty: string) => marks.note(key, (value) => ((value as string).trim() === '' ? empty : tokensShown(value as string)))
  // A number among others of one setting: its name above it.
  const number = (key: string, label: string, invalid: boolean) => (
    <div className={marks.box(key)}>
      <FieldHead label={label} htmlFor={fieldId(key)} mark={marks.note(key)} />
      {numberInput(key, invalid)}
    </div>
  )
  const numberField = (key: string, label: string, invalid: boolean, hint?: string) => (
    <Field className={marks.box(key)} label={label} hint={hint} htmlFor={fieldId(key)} mark={marks.note(key)} width="number" control={numberInput(key, invalid)} error={errorOf(key)} />
  )
  // A path or an address in one line; `empty` is what no value means.
  const monoField = (key: string, label: string, hint: string, empty: string) => (
    <Field
      className={marks.box(key)}
      label={label}
      hint={hint}
      htmlFor={fieldId(key)}
      mark={marks.note(key, (value) => ((value as string).trim() === '' ? empty : shown(value)))}
      control={
        <input
          id={fieldId(key)}
          className="settings__text settings__text--mono"
          autoComplete="off"
          spellCheck={false}
          value={text(key)}
          placeholder={empty}
          aria-invalid={errorOf(key) !== null}
          onChange={(event) => edit(key, event.target.value)}
        />
      }
      error={errorOf(key)}
    />
  )
  // A pick of one of a few, under its name.
  const select = (key: string, label: string, options: readonly { value: string; label: string }[], hint?: string) => (
    <Field
      className={marks.box(key)}
      label={label}
      hint={hint}
      htmlFor={fieldId(key)}
      mark={marks.note(key, (value) => options.find((option) => option.value === value)?.label ?? String(value))}
      width="select"
      control={<Select id={fieldId(key)} className="settings__text" value={text(key)} options={options} onChange={(value) => edit(key, value)} />}
      error={errorOf(key)}
    />
  )
  const pick = (key: string, label: string, options: readonly { value: string; label: string }[]) => (
    <div className={marks.box(key)}>
      <ErrorStrip error={errorOf(key)} wide>
        <Select id={fieldId(key)} className="settings__text" label={label} value={text(key)} options={options} onChange={(value) => edit(key, value)} />
      </ErrorStrip>
    </div>
  )
  const check = (key: string, label: string, hint: string, disabled = false, error = key) => (
    <SwitchField className={marks.box(key)} label={label} hint={hint} checked={draft.edit[key] as boolean} disabled={disabled} mark={marks.note(key)} onChange={(on) => edit(key, on)}>
      <FieldNote error={errorOf(error)} />
    </SwitchField>
  )
  // What may go against a provider's terms turns on only through a warning (BTN-996, BTN-2386).
  const risky = (key: string, label: string, hint: string, warning: string) => (
    <RiskSwitch
      className={marks.box(key)}
      label={label}
      hint={hint}
      checked={draft.edit[key] as boolean}
      mark={marks.note(key)}
      warning={{ title: t.shared.ownRiskTitle, text: warning, confirm: t.shared.ownRiskConfirm }}
      onChange={(on) => edit(key, on)}
    >
      <FieldNote error={errorOf(key)} />
    </RiskSwitch>
  )
  const kinds = draft.edit.kinds as readonly CiKind[]
  const unguarded = !(draft.edit.guard as boolean)
  const handoffsOff = !(draft.edit.contextHandoffs as boolean)
  const anyButton = !(draft.edit.browserAskRisky as boolean)
  const launchAccount = text(`accounts.${text('provider')}`)
  const launchForm = { provider: text('provider'), profile: text('profile') || null, accounts: providerMap('accounts', draft.edit) }
  const launchError = keysOf('launch').map(errorOf).find((error) => error !== null) ?? null
  const launchShown = (value: Value, key: string) =>
    key === 'provider' ? providerName(String(value)) : key === 'profile' ? (profileOf(config.profiles, String(value))?.name ?? t.launch.noProfile) : folderLabel(state.account, String(value))
  // The threshold in force under each share (EKR-206): Claude's compaction comes by the launch profile's window, or by
  // the largest of the live sessions of the projects on the shared launch where the profile names none.
  const sharedRun = launchSettings(config.profiles, launchForm)
  const ownLaunch = (project: string) => {
    const form = config.projects[project]
    return form !== undefined && (form.profile !== null || form.provider !== null)
  }
  const claudeWindow = sharedRun.profile.window ?? liveClaudeWindow(state.sessions, state.tasks, (project) => !ownLaunch(project))
  const cuts = checkpointCuts(handoffsOff || text('checkpointTokens').trim() !== '' || sharedRun.provider !== CLAUDE ? null : claudeWindow, sharesOf(draft.edit))
  const languages = LANGUAGES.map((language) => ({ value: language, label: t.shared.languages[language] }))

  const modesFailure = modes.failure !== null && <p className="notice notice--error">{say(modes.failure)}</p>

  const groups: Record<GroupId, () => ReactNode> = {
    chain: () => (
      <>
        <Section title={t.shared.sections.run}>
          <SwitchField
            className="settings__field"
            label={t.status.unattended}
            hint={t.status.unattendedHint}
            {...modeSwitch('chain/unattended', state.unattended)}
          />
          {modesFailure}
          {numberField('quietMinutes', t.settings.quietMinutes, wholeOf(text('quietMinutes'), 1) === undefined || errorOf('quietMinutes') !== null, `${t.settings.quietMinutesHint} ${t.shared.forProjects}`)}
          {numberField('wakeMinutes', t.settings.wakeMinutes, wholeOf(text('wakeMinutes'), 0) === undefined || errorOf('wakeMinutes') !== null, `${t.settings.wakeMinutesHint} ${t.shared.forProjects}`)}
          {/* With machines elsewhere `parallel` is this machine's capacity, set on its page (BTN-1272). */}
          {severalMachines(state) && state.ownMachine !== undefined ? (
            <Field
              className="settings__field"
              label={t.machinePage.capacityOwn}
              hint={t.machinePage.sharedHint}
              width="fit"
              control={
                <span className="settings__value-link">
                  <span>{text('parallel')}</span>
                  <Link to={machinePath(state.ownMachine)}>{t.machinePage.open}</Link>
                </span>
              }
            />
          ) : (
            numberField('parallel', t.shared.parallel, wholeOf(text('parallel'), 1) === undefined || errorOf('parallel') !== null, t.shared.parallelHint)
          )}
          {/* Machines only for now (BTN-996): a switch of accounts on one machine is BTN-125's. */}
          {severalMachines(state) && risky('switchOnLimit', t.shared.switchOnLimit, t.shared.switchOnLimitHint, t.shared.switchOnLimitWarning)}
        </Section>
        <Section title={t.shared.sections.tasks}>
          {select(
            'brief',
            t.settings.brief,
            [
              { value: '', label: t.settings.briefAuto },
              { value: 'true', label: t.settings.on },
              { value: 'false', label: t.settings.off },
            ],
            t.settings.briefHint,
          )}
          {check('fillMilestone', t.settings.fillMilestone, `${t.settings.fillMilestoneHint} ${t.shared.forProjects}`)}
          {select(
            'defaultGit',
            t.shared.defaultGit,
            [
              { value: '', label: t.shared.defaultGitAuto },
              { value: 'true', label: t.shared.defaultGitOn },
              { value: 'false', label: t.shared.defaultGitOff },
            ],
            t.shared.defaultGitHint,
          )}
        </Section>
      </>
    ),
    rules: () => (
      <VocabularyReading.Provider value={reading}>
        <RuleForm
          level="shared"
          rules={chain}
          inherited={DEFAULT_RULES}
          origins={originsAt('shared')}
          profileName={null}
          statuses={knownStatuses(
            vocabularies.map((each) => each.statuses),
            state.tasks.map((task) => task.status),
            chain,
          )}
          labels={choices.labels}
          onEdit={(changes) => editAll(changes.map(([key, value]) => [key, ruleText(value)]))}
          errorOf={errorOf}
          marks={marks}
        />
        <Section title={t.settings.milestones} hint={`${t.settings.milestonesHint} ${t.shared.forProjects}`}>
          <MilestoneFields
            level="shared"
            rules={chain}
            inherited={DEFAULT_RULES}
            origins={originsAt('shared')}
            milestones={choices.milestones}
            text={text}
            onEdit={editAll}
            errorOf={errorOf}
            marks={marks}
          />
        </Section>
      </VocabularyReading.Provider>
    ),
    models: () => (
      <>
        <Section title={t.shared.sections.agent}>
          <ProviderCards
            columns={[
              { key: 'execution', label: t.shared.execution, hint: t.shared.executionHint },
              { key: 'cli', label: t.shared.cli, hint: t.shared.cliHint },
            ]}
            providers={offered}
            cell={(column, provider) => {
              const name = providerName(provider)
              // The CLI's source is a field of the form, saved with Execution, so the service judges the pair as the form
              // holds it (BTN-682); a missing checked copy is offered for download once the save lands (`useCommand`).
              if (column === 'cli') {
                if (!state.cliCopies?.[provider]) return null
                const key = `cli.${provider}`
                return (
                  <div className={marks.box(key)}>
                    <CliSourceChoice
                      provider={provider}
                      label={t.shared.cliOf(name)}
                      execution={text(`execution.${provider}`)}
                      picked={same(key, draft.edit[key]!, saved[key]!) ? undefined : (text(key) as CliSource)}
                      onPick={(source) => edit(key, source)}
                    />
                  </div>
                )
              }
              const modes = EXECUTION_MODES[provider]
              return modes === undefined
                ? null
                : pick(
                    `execution.${provider}`,
                    t.shared.executionOf(name),
                    modes.map((mode) => ({ value: mode, label: modeLabel(mode) })),
                  )
            }}
            cellMark={(column, provider) => {
              const key = `${column}.${provider}`
              if (column === 'cli') return marks.note(key, (value) => (value === 'system' ? cliText().yoursShort : value === 'latest' ? cliText().latestShort : cliText().checkedShort))
              return marks.note(key, (value) => modeLabel(String(value)))
            }}
          />
          {check('cliCheck', t.shared.cliCheck, t.shared.cliCheckHint)}
          {risky('claudeResets', t.shared.claudeResets, t.shared.claudeResetsHint, t.shared.claudeResetsWarning)}
        </Section>
        <Section title={t.shared.sections.prompts}>
          <div className={marks.box('prompt')}>
            <FieldHead label={t.settings.prompt} hint={t.shared.promptHint} htmlFor={fieldId('prompt')} mark={marks.note('prompt', (value) => ((value as string).trim() === '' ? t.shared.none : (value as string)))} />
            <ErrorStrip error={errorOf('prompt')} wide>
              <textarea
                id={fieldId('prompt')}
                className="settings__text"
                rows={5}
                value={text('prompt')}
                placeholder={t.shared.promptPlaceholder}
                onChange={(event) => edit('prompt', event.target.value)}
              />
            </ErrorStrip>
          </div>
          {select('promptLanguage', t.shared.promptLanguage, languages)}
        </Section>
      </>
    ),
    launch: () => (
      <>
        <Section title={t.launch.byDefault}>
          <Field
            className={marks.box(keysOf('launch'))}
            label={t.launch.choice}
            hint={t.launch.choiceHint}
            htmlFor={fieldId('profile')}
            mark={marks.note(keysOf('launch'), launchShown)}
            control={
              <LaunchPick
                id={fieldId('profile')}
                className="settings__text"
                above={null}
                choice={{ profile: text('profile') || null, account: launchAccount === '' ? null : { provider: text('provider'), key: launchAccount } }}
                onPick={({ profile, account }) =>
                  editAll([['profile', profile ?? ''], ...(account === null ? [] : ([['provider', account.provider], [`accounts.${account.provider}`, account.key]] as [string, Value][]))])
                }
                line={launchError === null ? waitLine(waitOf(undefined, launchSettings(config.profiles, launchForm), state.account, new Date(), linkedNames(state.modelNames, state.modelLacks)), state.account, new Date()) : { tone: 'error', text: sayAtField(launchError) }}
              />
            }
          />
        </Section>
        <LaunchProfiles state={state} />
      </>
    ),
    sessions: () => (
      <>
        <Section title={t.shared.sections.tools}>
          <SwitchField
            className="settings__field"
            label={t.status.trim}
            hint={t.status.trimHint}
            {...modeSwitch('chain/trim', state.trimTools)}
          />
          {modesFailure}
          <div className={marks.box('hiddenSkills')}>
            <FieldHead label={t.shared.hiddenSkills} hint={t.shared.hiddenSkillsHint} count={tagsOf(text('hiddenSkills')).length} mark={marks.note('hiddenSkills')} />
            <HiddenSkills state={state} value={text('hiddenSkills')} invalid={errorOf('hiddenSkills') !== null} onChange={(value) => edit('hiddenSkills', value)} />
            <FieldNote error={errorOf('hiddenSkills')} />
          </div>
        </Section>
        <Section title={t.shared.sections.browser} hint={t.shared.browserHint}>
          {check('browserAskForeign', t.shared.browserAskForeign, t.shared.browserAskForeignHint)}
          {check('browserAskRisky', t.shared.browserAskRisky, t.shared.browserAskRiskyHint)}
          <div className={anyButton ? 'settings__nested settings__guarded settings__guarded--off' : 'settings__nested settings__guarded'} inert={anyButton}>
            <div className={marks.box('browserRisky')}>
              <FieldHead label={t.shared.browserRisky} hint={t.shared.browserRiskyHint} count={tagsOf(text('browserRisky')).length} mark={marks.note('browserRisky')} />
              <TagList
                field="browserRisky"
                label={t.shared.browserRisky}
                value={text('browserRisky')}
                add={t.shared.browserRiskyAdd}
                empty={t.shared.browserRiskyEmpty}
                factory={DEFAULT_RISKY}
                finds={(word, label) => isRisky(label, [word])}
                first={WORDS_SHOWN}
                invalid={errorOf('browserRisky') !== null}
                onChange={(value) => edit('browserRisky', value)}
              />
              <FieldNote error={errorOf('browserRisky')} />
            </div>
          </div>
          {check('browserAskSend', t.shared.browserAskSend, t.shared.browserAskSendHint)}
          {check('browserAskFiles', t.shared.browserAskFiles, t.shared.browserAskFilesHint)}
          <DownloadsFolderField />
          <PasskeysField />
        </Section>
        <SharedRuleFiles />
        <ProtectionSettings value={text('protection')} onChange={value => edit('protection', value)} error={errorOf('protection')} />
        <Section title={t.shared.sections.context}>
          <div className="settings__field">
            <FieldHead label={t.shared.context} hint={t.shared.contextHint} />
            <div className="settings__row">
              {number('warn', t.shared.contextWarn, amountOf(text('warn')) === undefined)}
              {number('danger', t.shared.contextDanger, amountOf(text('danger')) === undefined)}
            </div>
            <FieldNote error={errorOf('context')} />
          </div>
          {check('contextHandoffs', t.shared.contextHandoffs, `${t.shared.contextHandoffsHint} ${t.shared.forProjects}`)}
          <div className="settings__nested">
            <Field
              className={marks.box('checkpointTokens')}
              label={t.shared.checkpointTokens}
              hint={t.shared.checkpointTokensHint}
              htmlFor={fieldId('checkpointTokens')}
              mark={tokensNote('checkpointTokens', t.shared.checkpointTokensPlaceholder)}
              width="tokens"
              control={tokensInput('checkpointTokens', countFrom(text('checkpointTokens'), 0) === undefined, {
                placeholder: t.shared.checkpointTokensPlaceholder,
                disabled: handoffsOff,
              })}
              error={errorOf('checkpointTokens')}
            />
            <div className="settings__field">
              <FieldHead label={t.shared.checkpointShares} hint={t.shared.checkpointSharesHint} />
              <div className="settings__row">
                {SHARE_KEYS.map((key) => (
                  <div key={key} className={marks.box(key)}>
                    <FieldHead label={t.shared[key]} htmlFor={fieldId(key)} mark={marks.note(key)} />
                    <ShareStrip cut={cuts[key]}>{numberInput(key, shareOf(text(key)) === undefined, { disabled: handoffsOff })}</ShareStrip>
                  </div>
                ))}
              </div>
              <FieldNote error={errorOf('checkpointShares')} />
            </div>
          </div>
        </Section>
        <Section title={t.shared.sections.cacheChats}>
          <SectionLabel>{t.shared.claude}</SectionLabel>
          {select(
            'cacheTtl',
            t.shared.cacheTtl,
            [
              { value: '', label: t.shared.cacheTtlAuto },
              { value: '5m', label: t.shared.cacheTtl5m },
              { value: '1h', label: t.shared.cacheTtl1h },
            ],
            t.shared.cacheTtlHint,
          )}
          {numberField('keepWarm', t.shared.keepWarm, wholeOf(text('keepWarm'), 0) === undefined || errorOf('keepWarm') !== null, t.shared.keepWarmHint)}
          <SectionLabel>{t.shared.chats}</SectionLabel>
          {numberField('chatSessions', t.shared.chatSessions, wholeOf(text('chatSessions'), 1) === undefined || errorOf('chatSessions') !== null, t.shared.chatSessionsHint)}
        </Section>
      </>
    ),
    ci: () => (
      <Section title={t.settings.sections.guard}>
        {check('guard', t.settings.guard, t.settings.guardHint)}
        <div className={unguarded ? 'settings__nested settings__guarded settings__guarded--off' : 'settings__nested settings__guarded'}>
          <fieldset className={marks.box('kinds', 'settings__field settings__group')}>
            <legend>
              <FieldHead label={t.settings.ci} hint={t.settings.ciHint} mark={marks.note('kinds', (value) => shown((value as CiKind[]).map((kind) => t.settings.ciKinds[kind])))} />
            </legend>
            <div className="settings__checks">
              {CI_KINDS.map((kind) => (
                <label key={kind} className="settings__check">
                  <input
                    type="checkbox"
                    checked={kinds.includes(kind)}
                    disabled={unguarded}
                    onChange={(event) => edit('kinds', CI_KINDS.filter((each) => (each === kind ? event.target.checked : kinds.includes(each))))}
                  />
                  {t.settings.ciKinds[kind]}
                </label>
              ))}
            </div>
            <FieldNote error={errorOf('ci')} />
          </fieldset>
          <Field
            className={marks.box('wait')}
            label={t.settings.ciWait}
            hint={t.settings.ciWaitHint}
            htmlFor={fieldId('wait')}
            mark={marks.note('wait', (value) => ((value as string).trim() === '' ? t.settings.ciWaitPlaceholder : shown(value)))}
            width="number"
            control={numberInput('wait', minutesOf(text('wait')) === undefined, { placeholder: t.settings.ciWaitPlaceholder, disabled: unguarded })}
          />
          {check('recheck', t.settings.recheckMain, t.settings.recheckMainHint, unguarded)}
          {check('fixTask', t.settings.fixTask, t.settings.fixTaskHint, unguarded)}
          {check('rerun', t.settings.rerunFailed, t.settings.rerunFailedHint, unguarded)}
        </div>
        {check('landingHold', t.settings.landingHold, `${t.settings.landingHoldHint} ${t.shared.forProjects}`)}
      </Section>
    ),
    page: () => (
      <>
        <Section title={t.shared.sections.interface}>
          {select('language', t.shared.language, [{ value: '', label: t.shared.languageAuto }, ...languages])}
          {/* Not a config key: kept in this browser and applied at once, outside the draft (BTN-1089). */}
          <Field className="settings__field" label={t.shared.theme} hint={t.shared.themeHint} width="fit" control={<ThemeSwitch words />} />
          <Field
            className={marks.box('browserVideo')}
            label={t.shared.browserVideo}
            hint={t.shared.browserVideoHint}
            mark={marks.note('browserVideo', (value) => t.shared.browserViews[value === true ? 'video' : 'mirror'])}
            width="fit"
            control={
              <Segmented
                label={t.shared.browserVideo}
                options={[['mirror', t.shared.browserViews.mirror], ['video', t.shared.browserViews.video]]}
                value={draft.edit.browserVideo === true ? 'video' : 'mirror'}
                onChange={(view) => edit('browserVideo', view === 'video')}
              />
            }
            error={errorOf('browserVideo')}
          />
          {check('updatesCheck', t.shared.updatesCheck, t.shared.updatesCheckHint, false, 'updates')}
          {check('updatesNotify', t.shared.updatesNotify, t.shared.updatesNotifyHint)}
          {numberField('attachmentLimit', t.shared.attachmentLimit, wholeOf(text('attachmentLimit'), 1) === undefined || errorOf('attachmentLimit') !== null, t.shared.attachmentLimitHint)}
        </Section>
      </>
    ),
    signIn: () => (
      <Section title={t.shared.sections.addresses}>
        <div className={marks.box('allowedHosts')}>
          <FieldHead label={t.shared.allowedHosts} hint={t.shared.allowedHostsHint} count={tagsOf(text('allowedHosts')).length} mark={marks.note('allowedHosts')} />
          <TagList
            field="allowedHosts"
            label={t.shared.allowedHosts}
            value={text('allowedHosts')}
            add={t.shared.allowedHostsAdd}
            empty={t.shared.allowedHostsEmpty}
            mono
            invalid={errorOf('allowedHosts') !== null}
            onChange={(value) => edit('allowedHosts', value)}
          />
          <FieldNote error={errorOf('allowedHosts')} />
        </div>
      </Section>
    ),
    machines: () => (
      <>
        <Section title={t.shared.sections.connect}>
          <Field
            className={marks.box('machinesAddress')}
            label={t.shared.machinesAddress}
            hint={t.shared.machinesAddressHint}
            htmlFor={fieldId('machinesAddress')}
            mark={marks.note('machinesAddress', (value) => ((value as string).trim() === '' ? t.shared.machinesAddressNone : shown(value)))}
            control={
              <HubAddressField
                id={fieldId('machinesAddress')}
                value={text('machinesAddress')}
                invalid={errorOf('machinesAddress') !== null}
                onChange={(value) => edit('machinesAddress', value)}
              />
            }
            error={errorOf('machinesAddress')}
          />
          {/* With several machines "+ Machine" is at the foot of the machines panel; with one there is no panel, so the first is added from here. */}
          {!poolShown(state) && <Field
            className="settings__field"
            label={t.machines.title}
            hint={t.machines.addHint}
            width="fit"
            control={
              <button type="button" className="button" onClick={() => openAddMachine()}>
                {t.machines.add}
              </button>
            }
          />}
        </Section>
      </>
    ),
    database: () => <StateDbSettings state={state} />,
    backup: () => (
      <>
        <BackupStatus state={state} />
        {/* The mirror alone would be a card of one field: it is a part of the copies' card. */}
        <Section title={t.shared.sections.copiesMirror}>
          <SectionLabel>{t.shared.backupCopies}</SectionLabel>
          {monoField('backupDir', t.shared.backupDir, t.shared.backupDirHint, t.shared.backupDirDefault)}
          {numberField('backupKeep', t.shared.backupKeep, wholeOf(text('backupKeep'), 1) === undefined || errorOf('backupKeep') !== null, t.shared.backupKeepHint)}
          <SectionLabel>{t.shared.memoryMirrorTitle}</SectionLabel>
          {monoField('memoryMirror', t.shared.memoryMirror, t.shared.memoryMirrorHint, t.shared.memoryMirrorNone)}
        </Section>
      </>
    ),
    stats: () => (
      <>
        <Section title={t.shared.compare} hint={t.shared.compareHint}>
          <div className="settings__row">
            {number('minTasks', t.shared.minTasks, wholeOf(text('minTasks'), 1) === undefined)}
            {number('minSessions', t.shared.minSessions, wholeOf(text('minSessions'), 1) === undefined)}
            {number('days', t.shared.days, wholeOf(text('days'), 1) === undefined)}
          </div>
        </Section>
        <Section title={t.shared.sections.other}>
          {numberField('otherBelow', t.shared.otherBelow, amountOf(text('otherBelow')) === undefined, t.shared.otherBelowHint)}
          <div className={marks.box('moves')}>
            <FieldHead label={t.shared.moves} hint={t.shared.movesHint} mark={marks.note('moves')} />
            <RowsTable
              field="moves"
              encode={(rows) => linesText(rows.map(lineOf))}
              label={t.shared.moves}
              fold={t.shared.movesRest}
              columns={[
                { title: t.shared.movesFrom, placeholder: examplePaths(state.platform).movedFrom, mono: true },
                { title: t.shared.movesTo, placeholder: examplePaths(state.platform).movedTo, mono: true },
              ]}
              rows={rowsOf(text('moves')).map(pairOf)}
              empty={t.shared.none}
              onChange={(rows) => edit('moves', linesText(rows.map(lineOf)))}
            />
          </div>
          <FieldNote error={errorOf('stats')} />
        </Section>
        <Section title={t.leaks.title}>
          <Field
            className="settings__field"
            label={t.leaks.settingsRow}
            width="fit"
            control={
              <Link className="button" to="/leaks">
                {t.leaks.settingsButton}
              </Link>
            }
          />
        </Section>
      </>
    ),
    trackers: () => <SettingsProfiles state={state} onRules={(id) => setOpen(profileGroup(id))} />,
    notices: () => <NoticeSettings />,
    notify: () => <NotifySettings state={state} />,
    packages: () => <PackageCatalog state={state} />,
    dictation: () => (
      <DictationWords
        idle={browserOnly(savedOf(state.secrets.variables))}
        words={text('dictationWords')}
        fixes={text('dictationFixes')}
        fillers={draft.edit.dictationFillers as boolean}
        marks={marks}
        errorOf={errorOf}
        edit={edit}
      />
    ),
  }

  const draftForm = (titled: boolean, between = false) => (
    <TableDraft value={{ draft, setDraft }}>
    <form
      ref={formRef}
      key={open}
      className={titled ? 'settings__form settings-page__form' : between ? 'settings__form settings__form--between' : 'settings__form'}
      aria-labelledby={titled ? 'settings-group' : undefined}
      onSubmitCapture={(event) => validateTables(event, invalidPending(draft, keysOf(open)))}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {titled && groupTitle(open)}
      {groups[open]()}
      {leftover !== null && <p className="notice notice--error">{say(leftover)}</p>}
      <SaveBar
        shown={dirty(open)}
        canSave={canSave}
        saving={sending || landing.on}
        late={landing.late}
        onRevert={() => revert(keysOf(open))}
      />
    </form>
    </TableDraft>
  )

  return (
    <div className="page settings-page">
      <header>
        <h1 className="page__title settings-page__title">
          {t.shared.title}
          <HelpTip text={`${t.shared.hint} ${t.shared.elsewhere}`} />
        </h1>
      </header>
      <div ref={bodyRef} className="settings-page__body">
        <SettingsNav
          sections={SECTIONS.map((section) => ({
            id: section.id,
            title: t.shared.navSections[section.id],
            groups: section.groups.map((id) => {
              const Icon = SHARED_ICONS[id]
              return { id, title: titleOf(id), icon: <Icon /> }
            }),
          }))}
          open={open}
          dirty={(id) => dirty(id as GroupId)}
          onOpen={setOpen}
        />
        {open === 'rules' ? (
          // The shared rules and each tracker profile's, under one switcher; a profile's rules are a form of their own.
          <section key={open} className="settings__form settings-page__form" aria-labelledby="settings-group">
            {groupTitle(open)}
            {ruled.length > 0 && <RuleScopes ruled={ruled} value={ruledOpen === undefined ? 'rules' : tab} dirty={dirty('rules')} onOpen={setOpen} />}
            {ruledOpen !== undefined ? <ProfileRules key={ruledOpen.id} state={state} profile={ruledOpen} /> : draftForm(false)}
          </section>
        ) : keysOf(open).length === 0 || open === 'signIn' || open === 'stats' || open === 'dictation' ? (
          // Every profile, notification, notice switch, package change and dictation card is applied on its own, so the tab is not a form; Tally's place and its classifier, a passkey or a device, the state database's place are applied on their own, beside the draft.
          <section key={open} className="settings__form settings-page__form" aria-labelledby="settings-group">
            {groupTitle(open)}
            {open === 'stats' ? (
              <>
                <TallySettings state={state} />
                <ClassifierSettings state={state} />
                {draftForm(false)}
              </>
            ) : open === 'dictation' ? (
              // Its two ways are forms of their own, checked and saved apart; the words are a part of the shared draft.
              <>
                <DictationSettings state={state} />
                {draftForm(false)}
              </>
            ) : open === 'signIn' ? (
              <SignInSettings state={state} addresses={draftForm(false, true)} />
            ) : (
              groups[open]()
            )}
          </section>
        ) : (
          draftForm(true)
        )}
      </div>
    </div>
  )
}
