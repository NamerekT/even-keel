import { useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import type { EvenKeelState } from '../../src/state.js'
import { pickLanguage, say, sentence, setAccountNames, setLanguage, setProjectLabels, t } from './i18n/index.js'
import { accountName } from './accountName.js'
import { ActivityBar } from './layout/ActivityBar.js'
import { BasementSlot } from './layout/Basement.js'
import { AppHeader } from './layout/AppHeader.js'
import { LoginDialog } from './layout/LoginDialog.js'
import { MachineLoginDialog } from './layout/MachineSignIns.js'
import { AddMachineDialog } from './layout/AddMachineDialog.js'
import { MachineArrivalToast } from './layout/MachineArrival.js'
import { ChainRefusalToast } from './layout/ChainRefusalToast.js'
import { MachineRequestDialog } from './layout/MachineRequest.js'
import { MachineFilterProvider } from './layout/MachineFilter.js'
import { MachinePanel } from './layout/MachinePanel.js'
import { EventToasts } from './layout/EventToasts.js'
import { FallbackToasts } from './layout/Fallbacks.js'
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
import { CliConsent } from './layout/CliCopies.js'
import { AccountsPage } from './pages/Accounts.js'
import { EventLogPage } from './pages/EventLogPage.js'
import { LOG_PATH } from './layout/eventLog.js'
import { knownSessions, knownTasks, pruneDrafts } from './pages/chatDraft.js'
import { Home } from './pages/Home.js'
import { MachinePage } from './pages/MachinePage.js'
import { NotFound } from './pages/NotFound.js'
import { Project } from './pages/Project.js'
import { ProjectAddPage } from './pages/ProjectAdd.js'
import { SetupPage } from './pages/Setup.js'
import { SETUP } from './pages/setupSteps.js'
import { SharedSettings } from './pages/SharedSettings.js'
import { StatusPage } from './pages/StatusPage.js'
import { StatsPage } from './stats/StatsPage.js'
import { LeaksPage } from './leaks/LeaksPage.js'
import { ToolsPage } from './tools/ToolsPage.js'

export function App() {
  const { state, link, blocked } = useLive()
  const [basement, setBasement] = useState<HTMLDivElement | null>(null)
  const addingAccount = addOf(new URLSearchParams(useLocation().search)) !== null
  const language = pickLanguage(state?.language ?? null, navigator.languages)
  setLanguage(language)
  setProjectLabels(state?.projectLabels ?? {})
  const accounts = state?.account.accounts ?? []
  setAccountNames(Object.fromEntries(accounts.map((entry) => [entry.key, accountName(entry, accounts)])))
  const pruned = useRef(false)
  useEffect(() => {
    if (state === null || pruned.current) return
    pruned.current = true
    void pruneDrafts(knownTasks(state), knownSessions(state))
  }, [state])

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
      </div>
    )
  }

  return (
    <MachineFilterProvider>
    <div className="app" key={language}>
      <ActivityBar />
      <AppHeader />
      {state !== null && <MachinePanel state={state} />}
      {state !== null && <SearchBar state={state} />}
      <main className="content">
        <Loading busy={state === null && link !== 'stale'} label={t.app.connecting} fit="page">
          {state === null ? (
            <p className="placeholder">{t.app.noServer}</p>
          ) : (
            <BasementSlot.Provider value={basement}>
              <Routes>
                <Route path="/" element={<Home state={state} />} />
                <Route path="/p/:id" element={<ProjectRoute state={state} />} />
                <Route path="/projects/add" element={<ProjectAddPage state={state} />} />
                <Route path="/stats" element={<StatsPage state={state} />} />
                <Route path="/leaks" element={<LeaksPage state={state} />} />
                <Route path={LOG_PATH} element={<EventLogPage state={state} />} />
                <Route path={SETUP} element={<SetupPage state={state} />} />
                <Route path="/tools" element={<ToolsPage state={state} />} />
                <Route path="/settings" element={<SharedSettings state={state} />} />
                <Route path="/status" element={<StatusPage state={state} />} />
                <Route path="/accounts" element={<AccountsPage state={state} />} />
                <Route path="/accounts/add" element={<LegacyAdd />} />
                <Route path="/machines/:id" element={<MachinePage state={state} />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
              <PageCard state={state} />
            </BasementSlot.Provider>
          )}
        </Loading>
      </main>
      <div className="app__basement" ref={setBasement} />
      {/* The add dialog walks its own sign-in in place. */}
      {state !== null && state.account.login !== null && !addingAccount && <LoginDialog account={state.account} />}
      {state !== null && <AddAccountDialog account={state.account} />}
      {state !== null && <AddMachineDialog state={state} />}
      {state !== null && <MachineRequestDialog state={state} />}
      {state !== null && state.account.login === null && <MachineLoginDialog />}
      <CliConsent />
      <UpdateWindow />
      <ToastStack>
        <UpdateProgressToast />
        <UpdateResultToast />
        <UpdateToast />
        <FallbackToasts />
        <EventToasts />
        <MachineArrivalToast />
        <ChainRefusalToast />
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
