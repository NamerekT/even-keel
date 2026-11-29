import { LANGUAGES, type Language } from '../../../src/language.js'
import type { EvenKeelState } from '../../../src/state.js'
import { accountName } from '../accountName.js'
import { language, t } from '../i18n/index.js'
import { Segmented } from '../stats/common.js'
import { CheckIcon } from '../ui/icons.js'
import { Row } from './settingsParts.js'
import { providerName } from './settingsRun.js'
import { Cards, type Save } from './SetupChoices.js'
import { setupFacts } from './SetupAsk.js'
import { accountShortName, quickGit, type SetupMode, type SetupStep } from './setupSteps.js'

/** A line of Quick's list: what it picks for a step, and whether the step is left to the person. */
export interface QuickRow {
  step: Exclude<SetupStep, 'start'>
  value: string
  aside: string
  /** The step's number among those Quick leaves; `null` — Quick closes it itself. */
  ask: number | null
}

/**
 * The Start step (BTN-1885): the language, one pick for the page and the prompts on Quick, the two apart on Advanced;
 * then Quick or Advanced, and under Quick what it picks, the steps it leaves to the person marked.
 */
export function StartStep({ state, mode, asks, save, sending, onMode }: { state: EvenKeelState; mode: SetupMode; asks: readonly SetupStep[]; save: Save; sending: boolean; onMode: (mode: SetupMode) => void }) {
  const shared = state.config.shared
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
              value={shared.language ?? language}
              onChange={(value) => void save({ language: value, promptLanguage: value })}
            />
          }
        />
        {!quick && (
          <Row
            className="setup__row"
            label={t.setup.promptLanguage}
            hint={t.setup.promptLanguageHint}
            control={<Segmented label={t.setup.promptLanguage} options={options} value={shared.promptLanguage} onChange={(value) => void save({ promptLanguage: value })} />}
          />
        )}
      </div>
      <Cards
        items={(['quick', 'advanced'] as const).map((each) => ({ id: each, title: t.setup.start.modes[each], hint: t.setup.start.modeHints[each] }))}
        chosen={mode}
        disabled={sending}
        onPick={onMode}
      />
      {quick ? <QuickList rows={quickRows(state, asks)} /> : <p className="setup__lead">{t.setup.start.advancedLead}</p>}
    </>
  )
}

function QuickList({ rows }: { rows: QuickRow[] }) {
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
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What Quick picks for each step, with the facts it found; `asks` are the steps it leaves to the person. */
export function quickRows(state: EvenKeelState, asks: readonly SetupStep[]): QuickRow[] {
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
  const agentRow = (): QuickRow => {
    const pick = setupFacts(state).agentPick
    if (pick === null) {
      const anyAccount = state.account.accounts.length > 0
      return { step: 'agent', value: anyAccount ? words.agentSeveral : words.agentNone, aside: anyAccount ? words.agentPick : words.agentSignIn, ask: ask('agent') }
    }
    const copy = state.cliCopies?.[pick.provider]
    const version = copy === undefined ? null : copy.source === 'system' ? (copy.installed ?? null) : copy.version
    const entry = state.account.accounts.find((each) => each.key === pick.key && each.agent === pick.provider)
    const name = providerName(pick.provider)
    return { step: 'agent', value: version === null ? name : `${name} ${version}`, aside: entry === undefined ? '' : words.signedIn(accountShortName(accountName(entry, state.account.accounts))), ask: null }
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
