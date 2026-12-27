import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import type { EvenKeelState } from '../../src/state.js'
import { pickLanguage, say, sentence, setAccountNames, setLanguage, setProjectLabels, t } from './i18n/index.js'
import { accountName } from './accountName.js'
import { ActivityBar } from './layout/ActivityBar.js'
import { PageTop } from './layout/PageTop.js'
import { BasementSlot } from './layout/Basement.js'
import { AppHeader } from './layout/AppHeader.js'
import { Rail } from './rail/Rail.js'
import { LoginDialog } from './layout/LoginDialog.js'
import { MachineLoginDialog } from './layout/MachineSignIns.js'
import { AddMachineDialog } from './layout/AddMachineDialog.js'
import { MachineArrivalToast } from './layout/MachineArrival.js'
import { ChainRefusalToast } from './layout/ChainRefusalToast.js'
import { LostRunToast } from './layout/LostRunToast.js'
import { EnteredChainToast } from './layout/EnteredChainToast.js'
import { ProfileSwapToast } from './layout/ProfileSwapToast.js'
import { PromptCopiedToast } from './layout/PromptCopiedToast.js'
import { MachineRequestDialog } from './layout/MachineRequest.js'
import { MachineFilterProvider } from './layout/MachineFilter.js'
import { MachinePanel } from './layout/MachinePanel.js'
import { EventToasts } from './layout/EventToasts.js'
import { UpdateProgressToast, UpdateResultToast, UpdateToast, UpdateWindow } from './layout/Updates.js'
import { CommandBlock } from './ui/blocks.js'
import { Loading } from './ui/Loader.js'
import { ToastStack } from './ui/Toast.js'
import { useLive } from './live/context.js'
import { projectOfPath, projectPath } from './state.js'
import { SearchBar } from './search/SearchBar.js'
import { PageCard } from './pages/OpenCard.js'
import { addOf, legacyAdd } from './accountAdd.js'
import { AddAccountDialog } from './layout/AddAccountDialog.js'
import { AccountSignInDialog } from './layout/AccountSignInDialog.js'
import { ownsLogin, signInOf, signPlan } from './accountSignIn.js'
import { machineLogin } from './machineSignIn.js'
import { CliConsent } from './layout/CliCopies.js'
import { AccountsPage } from './pages/Accounts.js'
import { EventLogPage } from './pages/EventLogPage.js'
import { knownSessions, knownTasks, pruneDrafts } from './pages/chatDraft.js'
import { useShadeClear } from './pages/webPush.js'
import { chatGone } from './pages/projectChats.js'
import { Home } from './pages/Home.js'
import { MachinePage } from './pages/MachinePage.js'
import { NotFound } from './pages/NotFound.js'
import { Project } from './pages/Project.js'
import { ProjectAddPage } from './pages/ProjectAdd.js'
import { SetupPage } from './pages/Setup.js'
import { SharedSettings } from './pages/SharedSettings.js'
import { StatusPage } from './pages/StatusPage.js'
import { StatsPage } from './stats/StatsPage.js'
import { LeaksPage } from './leaks/LeaksPage.js'
import { ToolsPage } from './tools/ToolsPage.js'
import { BlockedStateDbForm } from './pages/StateDbSettings.js'
import { ROUTES, type RouteId } from './routes.js'

/** The page of each route of `ROUTES`; a new route without one here does not compile. */
const PAGES: Record<RouteId, (state: EvenKeelState) => ReactNode> = {
  home: (state) => <Home state={state} />,
  stats: (state) => <StatsPage state={state} />,
  leaks: (state) => <LeaksPage state={state} />,
  log: (state) => <EventLogPage state={state} />,
  accounts: (state) => <AccountsPage state={state} />,
  settings: (state) => <SharedSettings state={state} />,
  tools: (state) => <ToolsPage state={state} />,
  status: (state) => <StatusPage state={state} />,
  project: (state) => <ProjectRoute state={state} />,
  machine: (state) => <MachinePage state={state} />,
  projectAdd: (state) => <ProjectAddPage state={state} />,
  setup: (state) => <SetupPage state={state} />,
  legacyAdd: () => <LegacyAdd />,
  notFound: () => <NotFound />,
}

export function App() {
  const { state, link, blocked, read } = useLive()
  const [basement, setBasement] = useState<HTMLDivElement | null>(null)
  const search = new URLSearchParams(useLocation().search)
  const addingAccount = addOf(search) !== null
  const signing = signInOf(search)
  const signingBy = state === null || signing === null ? null : signPlan(state, signing)
  const language = pickLanguage(state?.language ?? null, navigator.languages)
  setLanguage(language)
  setProjectLabels(state?.projectLabels ?? {})
  const accounts = state?.account.accounts ?? []
  setAccountNames(Object.fromEntries(accounts.map((entry) => [entry.key, accountName(entry, accounts)])))
  const pruned = useRef(false)
  useEffect(() => {
    if (state === null || pruned.current) return
    pruned.current = true
    void pruneDrafts(knownTasks(state), knownSessions(state), (id) => chatGone(read, id))
  }, [state])
  useShadeClear(state?.notify?.closed)

  if (blocked !== undefined) {
    // The command that gets out of stored state from a newer version (BTN-2019), under the text to copy.
    const command = blocked.code === 'storage.newerRolledBack' || blocked.code === 'storage.newerShown' ? blocked.params.command : undefined
    return (
      <div className="app" key={language}>
        <div className="banner banner--error" role="alert">
          <div className={command === undefined ? 'banner__inner' : 'banner__inner banner__inner--stack'}>
            <span>{t.app.blocked(sentence(say(blocked)))}</span>
            {command !== undefined && <CommandBlock command={command} className="banner__command" />}
          </div>
        </div>
        {/* The state database's Postgres refused or is unreachable (BTN-2163): its fields are fixed here. */}
        {blocked.code.startsWith('storage.') && <BlockedStateDbForm key={JSON.stringify(blocked)} />}
      </div>
    )
  }

  return (
    <MachineFilterProvider>
    <div className="app" key={language}>
      <PageTop />
      <ActivityBar />
      <AppHeader />
      <Rail />
      {state !== null && <MachinePanel state={state} />}
      {state !== null && <SearchBar state={state} />}
      <main className="content">
        <Loading busy={state === null && link !== 'stale'} label={t.app.connecting} fit="page">
          {state === null ? (
            <p className="placeholder">{t.app.noServer}</p>
          ) : (
            <BasementSlot.Provider value={basement}>
              <Routes>
                {ROUTES.map((route) => (
                  <Route key={route.id} path={route.path} element={PAGES[route.id](state)} />
                ))}
              </Routes>
              <PageCard state={state} />
            </BasementSlot.Provider>
          )}
        </Loading>
      </main>
      <div className="app__basement" ref={setBasement} />
      {/* The add dialog and the sign-in window of a notice walk their own sign-in in place. */}
      {state !== null && state.account.login !== null && !addingAccount && !(signingBy?.on === 'hub' && ownsLogin(signing, state.account.login, signing?.machine)) && <LoginDialog account={state.account} />}
      {state !== null && <AddAccountDialog account={state.account} />}
      {state !== null && signing !== null && signingBy !== null && <AccountSignInDialog state={state} target={signing} plan={signingBy} />}
      {state !== null && <AddMachineDialog state={state} />}
      {state !== null && <MachineRequestDialog state={state} />}
      {state !== null && state.account.login === null && (
        <MachineLoginDialog {...(signingBy?.on === 'machine' && signingBy.machine.login !== null && ownsLogin(signing, signingBy.machine.login, signing?.machine) && { except: signingBy.machine.machine })} />
      )}
      <CliConsent />
      <UpdateWindow />
      <ToastStack>
        <UpdateProgressToast />
        <UpdateResultToast />
        <UpdateToast />
        <EventToasts />
        <MachineArrivalToast />
        <ChainRefusalToast />
        <LostRunToast />
        <ProfileSwapToast />
        <EnteredChainToast />
        <PromptCopiedToast />
      </ToastStack>
    </div>
    </MachineFilterProvider>
  )
}

/** The add page of before BTN-352: the accounts list with the add dialog open at the same step. */
function LegacyAdd() {
  return <Navigate replace to={legacyAdd(new URLSearchParams(useLocation().search))} />
}

/** A link from before ids names the project by its key: it goes on to the id, keeping the task in the hash. */
function ProjectRoute({ state }: { state: EvenKeelState }) {
  const location = useLocation()
  const { project, byKey } = projectOfPath(state, useParams().id ?? '')
  if (byKey) return <Navigate replace to={{ pathname: projectPath(project), search: location.search, hash: location.hash }} />
  return <Project state={state} project={project} />
}
