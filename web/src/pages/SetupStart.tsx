import { PROVIDERS } from '../../../src/agent/providers.js'
import { LANGUAGES, type Language } from '../../../src/language.js'
import type { EvenKeelState } from '../../../src/state.js'
import { accountName } from '../accountName.js'
import { language, t } from '../i18n/index.js'
import { Segmented } from '../stats/common.js'
import { Glide } from '../ui/Glide.js'
import { CheckIcon } from '../ui/icons.js'
import { Row } from './settingsParts.js'
import { providerName } from './settingsRun.js'
import { Cards, type Save } from './SetupChoices.js'
import { setupFacts } from './SetupAsk.js'
import { accountShortName, cliSignInsOf, quickGit, type AgentPick, type SetupMode, type SetupStep } from './setupSteps.js'
import { useOptimistic } from '../live/useOptimistic.js'
import '../ui/projects.css'

/** Both languages are one key of `useOptimistic`: Quick's pick sets both, so quick picks fold into one command. */
interface Languages {
  language: Language | null
  promptLanguage: Language
}

const sameLanguages = (a: Languages, b: Languages) => a.language === b.language && a.promptLanguage === b.promptLanguage

/** A line of Quick's list: what it picks for a step, and whether the step is left to the person. */
export interface QuickRow {
  step: Exclude<SetupStep, 'start'>
  value: string
  aside: string
  /** A small line under the pick. */
  note?: string
  /** The row has "Change": Quick took the CLI's sign-in itself, and the person may pick on the Agent step instead. */
  change?: true
  /** The step's number among those Quick leaves; `null` — Quick closes it itself. */
  ask: number | null
}

/**
 * The Start step (BTN-1885): the language, one pick for the page and the prompts on Quick, the two apart on Advanced;
 * then Quick or Advanced, and under Quick what it picks, the steps it leaves to the person marked.
 */
export function StartStep({ state, mode, asks, agentPick, save, sending, onMode, onChangeAgent }: {
  state: EvenKeelState
  mode: SetupMode
  asks: readonly SetupStep[]
  agentPick: AgentPick | null
  save: Save
  sending: boolean
  onMode: (mode: SetupMode) => void
  onChangeAgent: () => void
}) {
  const shared = state.config.shared
  const savedLanguages: Languages = { language: shared.language, promptLanguage: shared.promptLanguage }
  const held = useOptimistic<Languages>({ languages: savedLanguages }, (_, next) => save(next), sameLanguages)
  const languages = held.shown('languages', savedLanguages)
  const busy = held.busy('languages')
  const options = LANGUAGES.map((each): [Language, string] => [each, t.shared.languages[each]])
  const quick = mode === 'quick'
  return (
    <>
      <div className="setup__rows">
        <Row
          className="setup__row"
          label={quick ? t.setup.start.language : t.setup.pageLanguage}
          hint={quick ? t.setup.start.languageHint : t.setup.pageLanguageHint}
          control={
            <Segmented
              label={quick ? t.setup.start.language : t.setup.pageLanguage}
              options={options}
              value={languages.language ?? language}
              busy={busy}
              onChange={(value) => held.set('languages', { language: value, promptLanguage: value })}
            />
          }
        />
        <Glide className="setup__more">
          {!quick && (
            <Row
              className="setup__row"
              label={t.setup.promptLanguage}
              hint={t.setup.promptLanguageHint}
              control={
                <Segmented
                  label={t.setup.promptLanguage}
                  options={options}
                  value={languages.promptLanguage}
                  busy={busy}
                  onChange={(value) => held.set('languages', { ...languages, promptLanguage: value })}
                />
              }
            />
          )}
        </Glide>
      </div>
      <Cards
        items={(['quick', 'advanced'] as const).map((each) => ({ id: each, title: t.setup.start.modes[each], hint: t.setup.start.modeHints[each] }))}
        chosen={mode}
        disabled={sending}
        onPick={onMode}
      />
      <Glide className="glide--wide">
        {quick ? <QuickList rows={quickRows(state, asks, agentPick)} disabled={sending} onChange={onChangeAgent} /> : <p className="setup__lead">{t.setup.start.advancedLead}</p>}
      </Glide>
    </>
  )
}

function QuickList({ rows, disabled, onChange }: { rows: QuickRow[]; disabled: boolean; onChange: () => void }) {
  return (
    <div className="setup-quick">
      <p className="setup-quick__head">{t.setup.start.quickHead}</p>
      <ul className="setup-quick__rows">
        {rows.map((row) => (
          <li key={row.step} className={row.ask === null ? 'setup-quick__row' : 'setup-quick__row setup-quick__row--ask'}>
            <span className={row.ask === null ? 'setup-quick__mark' : 'setup-quick__mark setup-quick__mark--ask'} aria-hidden="true">
              {row.ask === null ? <CheckIcon /> : row.ask}
            </span>
            <span className="setup-quick__name">{t.setup.steps[row.step]}</span>
            <span className="setup-quick__value">{row.value}</span>
            <span className="setup-quick__aside">{row.aside}</span>
            {row.change && (
              <button type="button" className="link-button setup-quick__change" disabled={disabled} onClick={onChange}>
                {t.setup.start.rows.change}
              </button>
            )}
            {row.note !== undefined && <span className="setup-quick__limits">{row.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * What Quick picks for each step, with the facts it found; `asks` are the steps it leaves to the person, `agentPick` its
 * agent (`null` once "Change" left the agent to the person).
 */
export function quickRows(state: EvenKeelState, asks: readonly SetupStep[], agentPick: AgentPick | null = setupFacts(state).agentPick): QuickRow[] {
  const shared = state.config.shared
  const words = t.setup.start.rows
  const ask = (step: SetupStep) => (asks.includes(step) ? asks.indexOf(step) + 1 : null)
  const git = state.git
  const gitRow = (): QuickRow => {
    const pick = quickGit(shared.defaultGit, git)
    if (pick === false) return { step: 'git', value: t.shared.defaultGitOff, aside: git !== undefined && git.version === null ? words.gitAbsent : words.gitOff, ask: null }
    if (git === undefined) return { step: 'git', value: t.setup.git.checking, aside: words.oneStep, ask: ask('git') }
    if (git.version === null) return { step: 'git', value: words.gitMissing, aside: words.gitInstall, ask: ask('git') }
    const who = pick === true ? words.commitsAs(git.name ?? '') : words.gitWho
    return { step: 'git', value: `Git ${git.version}`, aside: who, ask: pick === true ? null : ask('git') }
  }
  const agentName = (provider: string) => {
    const copy = state.cliCopies?.[provider]
    const version = copy === undefined ? null : copy.source === 'system' ? (copy.installed ?? null) : copy.version
    const name = providerName(provider)
    return version === null ? name : `${name} ${version}`
  }
  const agentRow = (): QuickRow => {
    const found = cliSignInsOf(PROVIDERS, state.cliCopies, state.account)
    if (agentPick?.adopt === true) {
      const signIn = found.find((each) => each.key === agentPick.key)
      const who = signIn?.status.email ?? signIn?.status.orgName ?? agentPick.key
      return { step: 'agent', value: agentName(agentPick.provider), aside: words.cliSignIn(who), note: words.cliShares(providerName(agentPick.provider)), change: true, ask: null }
    }
    if (agentPick === null) {
      const anyAccount = state.account.accounts.length > 0
      if (anyAccount) return { step: 'agent', value: words.agentSeveral, aside: words.agentPick, ask: ask('agent') }
      if (state.account.cliSignIns === undefined) return { step: 'agent', value: words.checkingCli, aside: '', ask: ask('agent') }
      const one = found.length === 1 ? found[0]! : undefined
      if (one !== undefined) return { step: 'agent', value: agentName(one.agent), aside: words.cliAdd(one.status.email ?? one.status.orgName ?? one.key), ask: ask('agent') }
      if (found.length > 1) return { step: 'agent', value: words.cliSeveral([...new Set(found.map((each) => providerName(each.agent)))].join(', ')), aside: words.cliPick, ask: ask('agent') }
      return { step: 'agent', value: words.agentNone, aside: words.agentSignIn, ask: ask('agent') }
    }
    const entry = state.account.accounts.find((each) => each.key === agentPick.key && each.agent === agentPick.provider)
    return { step: 'agent', value: agentName(agentPick.provider), aside: entry === undefined ? '' : words.signedIn(accountShortName(accountName(entry, state.account.accounts))), ask: null }
  }
  const stats = state.tally ?? 'off'
  return [
    gitRow(),
    agentRow(),
    { step: 'tracker', value: words.builtIn, aside: words.builtInAside, ask: null },
    { step: 'updates', value: words.updates, aside: words.updatesAside, ask: null },
    { step: 'stats', value: t.tally.modes[stats], aside: stats === 'off' ? words.statsAside : '', ask: null },
  ]
}
