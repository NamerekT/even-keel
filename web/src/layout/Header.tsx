import { useRef } from 'react'
import { Link, NavLink, useMatch } from 'react-router'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { headerAccount } from '../machineAccountView.js'
import { SETUP } from '../pages/setupSteps.js'
import { projectOfPath } from '../state.js'
import { ProjectLabel } from '../ui/ProjectLabel.js'
import { AccountBlock } from './AccountBlock.js'
import { Limits } from './Limits.js'
import { LeaksLink } from '../leaks/LeaksLink.js'
import { LogLink } from './LogLink.js'
import { MachineAccountsBlock } from './MachineAccounts.js'
import { useHeaderFit } from './useHeaderFit.js'
import { useMachineFilter } from './MachineFilter.js'
import { MachineBlock } from './MachinePanel.js'
import { MobileMenu } from './Menu.js'
import { NightSky, useNightDrawn } from './NightSky.js'
import { GearMenu } from './Status.js'
import { useNarrow } from './useNarrow.js'
import { useTabBadge } from './tabBadge.js'
import { useNow } from './useNow.js'
import { SearchButton } from '../search/SearchBar.js'
import './header.css'

const CLOCK_MS = 5_000

export function Header() {
  const { state } = useLive()
  const param = useMatch('/p/:id')?.params.id
  const project = param === undefined || state === null ? param : projectOfPath(state, param).project
  const now = useNow(CLOCK_MS)
  const narrow = useNarrow()
  useTabBadge(now)
  // The first run's setup is noise-free (BTN-346): no chain, account or limits yet to look at, the logo and the gear stay.
  const setup = useMatch(SETUP) !== null
  const live = setup ? null : state
  const levels = project === undefined ? undefined : live?.account.headerLevels?.[project]
  // In a machine's view the accounts are its own but on the own machine (BTN-1279).
  const machines = useMachineFilter()
  const picked = machines.selected
  const ownAccounts = !machines.shown || picked?.own === true
  // A phone shows the limits of the account the header's chip would name, as thin bars along the header's bottom (BTN-600).
  const phoneLimits = live === null ? undefined : headerAccount(live, machines.cards, machines.shown ? picked : null, project)?.limits
  // Unattended mode is a night sky on every page with the header, setup's included (BTN-1883).
  const night = state?.unattended === true
  const sky = useNightDrawn(night)
  const inner = useRef<HTMLDivElement>(null)
  useHeaderFit(inner, narrow)

  return (
    <header className={night ? 'header header--night' : 'header'}>
      {sky && <NightSky />}
      <div className="header__inner" ref={inner}>
        <nav className="header__nav" aria-label={t.header.nav}>
          <Link to="/" className="header__brand">
            <img className="header__logo" src="/favicon.svg" alt="" width={22} height={22} />
            <span className="header__name">Even Keel</span>
          </Link>
          {project !== undefined && (
            <>
              <span className="header__sep" aria-hidden="true">
                /
              </span>
              <span className="header__crumb">
                <ProjectLabel project={project} keyClass="header__crumb-key" />
              </span>
            </>
          )}
          {!narrow && !setup && (
            <>
              <span className="header__divider" aria-hidden="true" />
              <NavLink to="/stats" className="header__link">
                {t.header.stats}
              </NavLink>
              <LeaksLink className="header__link" />
              <LogLink className="header__link" />
            </>
          )}
        </nav>
        {narrow ? (
          <div className="header__aside">
            {live !== null && <SearchButton />}
            {live !== null && <MachineBlock />}
            <MobileMenu now={now} />
          </div>
        ) : (
          <div className="header__aside">
            {live !== null && <SearchButton />}
            {live !== null && <MachineBlock />}
            {live !== null && (ownAccounts ? <AccountBlock account={live.account} limits={live.limits} now={now} levels={levels} /> : <MachineAccountsBlock now={now} project={project} />)}
            <GearMenu now={now} />
          </div>
        )}
        {narrow && phoneLimits && (
          <div className="header__limits">
            <Limits limits={phoneLimits} now={now} />
          </div>
        )}
      </div>
    </header>
  )
}
