import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { noticeOf } from '../../../src/notice/notice.js'
import type { EvenKeelState, MachinePage as MachinePageView } from '../../../src/state.js'
import { formatAgo } from '../format.js'
import { say, t } from '../i18n/index.js'
import { checkText } from '../layout/MachineJoined.js'
import { useNow } from '../layout/useNow.js'
import { useMachineFilter, usePaintMachineStrip } from '../layout/MachineFilter.js'
import { hasProject } from '../machineView.js'
import { spanOf } from '../layout/MachinePanel.js'
import { every } from '../live/background.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { landingSessions } from '../completion.js'
import { accountColors, nearAccountColor } from '../machineColor.js'
import { machineAgents, machineChecks, osLabel } from '../machineAdd.js'
import { projectPath } from '../state.js'
import { packagesPath } from '../tools/packageGroups.js'
import { Band, Card, CommandBlock, EmptyState, Fact, FactList, PageHead } from '../ui/blocks.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { FoldList, FoldSlot } from '../ui/Fold.js'
import { Lamp } from '../ui/Lamp.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Loading } from '../ui/Loader.js'
import { MoreMenu } from '../ui/MoreMenu.js'
import { ProjectLabel } from '../ui/ProjectLabel.js'
import { RunLabelTag } from '../ui/RunLabelTag.js'
import { Tipped } from '../ui/Tipped.js'
import { IdentityButton } from './IdentityDialog.js'
import { MachineMemoryCard } from './MachineMemoryCard.js'
import { MachineRootsCard } from './MachineRootsCard.js'
import { BranchDriftBand } from './BranchField.js'
import { Field, SwitchField } from './settingsParts.js'
import { TakeOverButton } from './TakeOverButton.js'
import { FixButton } from './FixButtons.js'
import { PROXY_GUIDE } from './noticeFix.js'
import './settings.css'
import './machinePage.css'

/** Sessions and limits change without a `machines` event: the page reads itself again this often. */
const REREAD_MS = 15_000
const CLOCK_MS = 30_000
const PICK_REST_MS = 400

/** A commit by its first seven characters, as git shows it; a version stays whole. */
const shortRef = (ref: string): string => (/^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref)

/** The image's tag of the hub's version in the Compose folder's `.env`, then the pull or the rebuild of an own image. */
function ContainerSteps({ version }: { version: string }) {
  const text = t.machinePage
  return (
    <span className="machine-page__steps">
      <span className="machine-page__step">{text.containerEnv}</span>
      <CommandBlock command={`EVEN_KEEL_IMAGE_TAG=${version.replace(/^v/, '')}`} />
      <span className="machine-page__step">{text.containerPull}</span>
      <CommandBlock command="docker compose pull && docker compose up -d" />
      <span className="machine-page__step">{text.containerBuild}</span>
      <CommandBlock command="docker compose build --pull && docker compose up -d" />
    </span>
  )
}

/**
 * A machine elsewhere off the link and for how long (`ms`, `null` — the hub did not see it go), or `null` where it is on
 * the link or another band knows the cause: another protocol, a proxy that holds the stream (BTN-2236).
 */
export function offTheLink(page: Pick<MachinePageView, 'own' | 'online' | 'build' | 'streamHeld'>, since: number | null | undefined, now: number): { ms: number | null } | null {
  if (page.own || page.online || page.build?.gap === 'protocol' || page.streamHeld !== undefined) return null
  return { ms: since == null ? null : now - since }
}

/** Whether `VersionBands` has anything to say: another protocol, or an update that got stuck. */
const hasVersionBand = (page: MachinePageView): boolean =>
  !page.own && page.about !== null && page.build !== undefined && (page.build.gap === 'protocol' || page.about.follow !== undefined)

/**
 * The bands of a machine elsewhere on another build. Another protocol is refused at the handshake (BTN-1609): one band
 * says so, and that the machine moves by itself only when it can — not in a container (Docker replaces it, the band
 * gives the Compose commands, BTN-1440) and with no stuck update, whose reason joins that band (BTN-1945). A stuck
 * update on the hub's protocol is a band of its own, with "Update" where the link can ask for it.
 */
export function VersionBands({ page, reload }: { page: MachinePageView; reload: () => void | Promise<void> }) {
  const text = t.machinePage
  if (page.own || page.about === null || page.build === undefined) return null
  const { about, build } = page
  const boxed = about.container === true
  const follow = about.follow
  if (build.gap === 'protocol') {
    const stuck = follow === undefined ? '' : ` ${text.follow[follow.stuck](shortRef(follow.to))}`
    return (
      <Band tone="warn" className="machine-page__version">
        <span>{text.otherProtocol(about.api ?? 0, build.hubApi, !boxed && follow === undefined)}{!boxed && stuck}</span>
        {boxed ? (
          <ContainerSteps version={page.hubVersion} />
        ) : (
          about.commit === undefined && (
            <>
              {follow === undefined && <span className="machine-page__step">{text.otherProtocolManual(page.hubVersion)}</span>}
              <CommandBlock command={`even-keel update ${page.hubVersion}`} />
            </>
          )
        )}
      </Band>
    )
  }
  if (follow === undefined) return null
  return boxed ? (
    <Band tone="warn" className="machine-page__version">
      <span>{text.followContainer(follow.to)}</span>
      <ContainerSteps version={follow.to} />
    </Band>
  ) : (
    <Band tone="warn" action={build.update && build.moving === undefined ? <UpdateButton machine={page.id} reload={reload} /> : undefined}>
      {text.follow[follow.stuck](shortRef(follow.to))}
    </Band>
  )
}

/**
 * What stays on screen after a failed read: the page read before, unless the hub itself says there is no such machine.
 * A lost network or a hub that restarts says nothing about the machine (BTN-2236).
 */
export function pageAfterFailure<T>(shown: T | null | false, code: string): T | false {
  return shown === null || code === 'machines.unknown' ? false : shown
}

/**
 * The machine's page, read again at each `machines` event, every `REREAD_MS` and at `reload`, whose promise ends once
 * that read has landed; `null` while read, `false` — none.
 */
function useMachinePage(machine: string): { page: MachinePageView | null | false; reload: () => Promise<void> } {
  const { read, onMachines } = useLive()
  const [page, setPage] = useState<MachinePageView | null | false>(null)
  const loader = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    let live = true
    const load = () =>
      read<MachinePageView>('machines/view', { machine }).then(
        (next) => void (live && setPage(next)),
        (error: unknown) => void (live && setPage((shown) => pageAfterFailure(shown, noticeOf(error).code))),
      )
    loader.current = load
    void load()
    const off = onMachines(() => void load())
    const stop = every(() => void load(), REREAD_MS)
    return () => {
      live = false
      off()
      stop()
    }
  }, [machine])
  const reload = useCallback(() => loader.current(), [])
  return { page, reload }
}

/** `/machines/<id>` (BTN-1272): one machine of the hub, the own one or one elsewhere — its report, settings, pool and work. */
export function MachinePage({ state }: { state: EvenKeelState }) {
  const { id = '' } = useParams()
  const { page, reload } = useMachinePage(id)
  return (
    <div className="page machine-page">
      <Loading busy={page === null} label={t.machinePage.reading} fit="block">
        {page === false && (
          <EmptyState className="machine-page__gone" action={<Link to="/" className="button">{t.machinePage.home}</Link>}>{t.machinePage.gone}</EmptyState>
        )}
        {page !== null && page !== false && <MachineView state={state} page={page} reload={reload} />}
      </Loading>
    </div>
  )
}

function MachineView({ state, page, reload }: { state: EvenKeelState; page: MachinePageView; reload: () => Promise<void> }) {
  const now = useNow(CLOCK_MS)
  const navigate = useNavigate()
  const { send, sending, failure } = useCommand()
  const [revoking, setRevoking] = useState(false)
  // A colour being applied, shown before the server's answer (BTN-1515); null — the saved one.
  const [painting, setPainting] = useState<string | null>(null)
  const shown = painting ?? page.color
  usePaintMachineStrip(shown)
  const text = t.machinePage
  const { cards } = useMachineFilter()
  const off = offTheLink(page, cards.find((card) => card.id === page.id)?.offlineSince, now.getTime())
  const revoke = async () => {
    if (await send('machines/revoke', { machine: page.id })) navigate('/')
  }
  const more = page.own ? [] : [{ label: text.revoke, danger: true, pick: () => setRevoking(true) }]
  return (
    <div className="machine-page__body">
      <PageHead
        className="machine-page__head"
        title={<span className="machine-page__title"><MachineMark id={page.id} color={shown} size={32} label /><span className="cap-text">{page.name}</span></span>}
        actions={more.length > 0 ? <MoreMenu items={more} label={text.more} /> : undefined}
      >
        <span className={`chip machine-page__state${page.online ? ' machine-page__state--online' : ''}`}>{page.online ? text.online : text.offline}</span>
        {page.own && <span className="tag">{text.own}</span>}
      </PageHead>
      <FoldSlot>{off !== null && <Band tone="warn">{text.offlineBand(off.ms === null ? null : spanOf(off.ms))}</Band>}</FoldSlot>
      <FoldSlot>{hasVersionBand(page) && <VersionBands page={page} reload={reload} />}</FoldSlot>
      <FoldSlot>{page.streamHeld !== undefined && <Band tone="warn" action={<FixButton project={null} fix={{ to: 'guide', href: PROXY_GUIDE }} />}>{text.streamHeld}</Band>}</FoldSlot>
      <FoldSlot>{page.stateTooLarge !== undefined && <Band tone="warn">{text.stateTooLarge(page.stateTooLarge.bytes)}</Band>}</FoldSlot>
      <FoldList gapless appear={false} items={page.taken.map((each) => ({ key: each.project, children: (
        <Band tone="warn" action={<TakeOverButton project={each.project} owner={each.machine} name={each.name} machine={page.id} className="button button--small" />}>
          <span><ProjectLabel project={each.project} /> — {text.taken(each.name)}</span>
        </Band>
      ) }))} />
      <FoldList gapless appear={false} items={Object.entries(state.machineDrift ?? {}).flatMap(([project, machines]) => {
        const drift = machines[page.id]
        return drift === undefined ? [] : [{ key: project, children: <BranchDriftBand project={project} drift={drift} machine={page.id} lead={<ProjectLabel project={project} />} /> }]
      })} />
      <div className="machine-page__grid">
        <div className="machine-page__column">
          <SettingsCard page={page} reload={reload} show={setPainting} />
          <ReportCard state={state} page={page} now={now} reload={reload} />
          <MachineRootsCard page={page} reload={reload} />
        </div>
        <div className="machine-page__column">
          <ProjectsCard page={page} />
          {!page.own && <MachineMemoryCard state={state} page={page} reload={reload} />}
          <SessionsCard page={page} landing={landingSessions(state)} />
        </div>
      </div>
      {revoking && (
        <ConfirmDialog
          title={text.revokeTitle(page.name)}
          question={text.revokeQuestion}
          confirm={text.revoke}
          cancel={text.cancel}
          busy={sending}
          failure={failure === null ? undefined : say(failure)}
          onConfirm={() => void revoke()}
          onClose={() => setRevoking(false)}
        />
      )}
    </div>
  )
}

/**
 * The capacity and the colour: the capacity saved by its button, a colour applied at a click. The colour is `show`n
 * at once — at a click, at each step of the picker's drag — and dropped once the page read after the answer has
 * landed, or back to the saved one when the server refuses.
 */
function SettingsCard({ page, reload, show }: { page: MachinePageView; reload: () => Promise<void>; show: (color: string | null) => void }) {
  const text = t.machinePage
  const { send, sending, failure } = useCommand()
  const [capacity, setCapacity] = useState(String(page.capacity))
  useEffect(() => setCapacity(String(page.capacity)), [page.capacity])
  const value = Number(capacity)
  const valid = /^\d+$/.test(capacity.trim()) && value >= 1
  const changed = valid && value !== page.capacity
  // The picker's colour as dragged: sent once it rests, not at each step of the drag.
  const [drawn, setDrawn] = useState(page.color)
  useEffect(() => setDrawn(page.color), [page.color])
  useEffect(() => {
    if (drawn === page.color) return
    const timer = setTimeout(() => void paint(drawn, drawn), PICK_REST_MS)
    return () => clearTimeout(timer)
  }, [drawn])
  const near = useMemo(() => nearAccountColor(drawn, accountColors()), [drawn])
  // Each colour asked for, so an answer to an older one never drops a newer one shown.
  const attempt = useRef(0)
  const save = async () => {
    if (await send('machines/capacity', { machine: page.id, capacity: value })) void reload()
  }
  const paint = async (color: string | null, seen: string) => {
    const mine = ++attempt.current
    const saved = page.color
    show(seen)
    const done = await send('machines/color', { machine: page.id, color })
    if (done) await reload()
    if (attempt.current !== mine) return
    show(null)
    if (!done) setDrawn(saved)
  }
  const drag = (color: string) => {
    attempt.current++
    setDrawn(color)
    show(color === page.color ? null : color)
  }
  // "Own settings" writes at once (`useOptimistic`) until the page read again carries it.
  const ownConfig = useOptimistic<boolean>(page.ownConfig === undefined ? {} : { [page.id]: page.ownConfig }, async (machine, on) => {
    const done = await send('machines/ownConfig', { machine, on })
    if (done) await reload()
    return done
  })
  return (
    <Card title={text.settings} titleId="machine-settings" className="machine-page__settings">
      <Field
        className="settings__field"
        label={page.own ? text.capacityOwn : text.capacity}
        hint={page.own ? text.capacityOwnHint : text.capacityHint}
        htmlFor="machine-capacity"
        width="fit"
        control={
          <span className="machine-page__capacity">
          <input
            id="machine-capacity"
            className="settings__text machine-page__number"
            autoComplete="off"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={capacity}
            aria-invalid={!valid}
            onChange={(event) => setCapacity(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && changed) void save()
            }}
          />
          <button type="button" className="button button--small button--primary" disabled={!changed || sending} onClick={() => void save()}>
            {text.save}
          </button>
          </span>
        }
      >
        {!valid && <span className="settings__error">{text.capacityBad}</span>}
      </Field>
      <Field
        className="settings__field"
        label={text.color}
        hint={text.colorHint}
        htmlFor="machine-color"
        control={
          <span className="machine-page__colors">
          {page.palette.map((color) => (
            <button
              key={color}
              type="button"
              className="machine-page__swatch"
              style={{ background: color }}
              aria-label={text.swatch(color)}
              aria-pressed={page.picked && page.color === color}
              disabled={sending}
              onClick={() => void paint(color, color)}
            />
          ))}
          <Tipped tip={text.colorOwn} inline>
            <input
              id="machine-color"
              className="machine-page__picker"
              type="color"
              value={drawn}
              aria-label={text.colorOwn}
              disabled={sending}
              onChange={(event) => drag(event.target.value)}
            />
          </Tipped>
          {page.picked && (
            <Tipped tip={text.colorPaletteHint} inline>
              <button type="button" className="button button--small" disabled={sending} onClick={() => void paint(null, page.paletteColor)}>
                {text.colorPalette}
              </button>
            </Tipped>
          )}
          </span>
        }
      >
        {near && <p className="machine-page__state">{text.colorNear}</p>}
      </Field>
      {page.ownConfig !== undefined && (
        <SwitchField
          className="settings__field"
          label={text.ownConfig}
          hint={text.ownConfigHint}
          checked={ownConfig.shown(page.id, page.ownConfig)}
          busy={ownConfig.busy(page.id)}
          onChange={(on) => ownConfig.set(page.id, on)}
        />
      )}
      <FoldSlot>
        {failure !== null && (
          <p role="alert" className="notice notice--error">
            {say(failure)}
          </p>
        )}
      </FoldSlot>
    </Card>
  )
}

/**
 * What the machine reported, a fact each: its system, Even Keel, when it joined, Node, git with its name and e-mail,
 * the agents' CLIs as tags. What follows from a failed check is the tip of its value.
 * Under them, git's name and e-mail set there by the setup's dialog (BTN-1503), while the machine is on the link.
 */
function ReportCard({ state, page, now, reload }: { state: EvenKeelState; page: MachinePageView; now: Date; reload: () => void }) {
  const text = t.machinePage
  const about = page.about
  const { cards } = useMachineFilter()
  if (about === null) {
    return (
      <Card title={text.report} titleId="machine-report">
        <p className="machine-page__empty">{text.reportNone}</p>
      </Card>
    )
  }
  const node = checkText(machineChecks(about, [])[0]!)
  const { found, lacking } = machineAgents(about, page.missing, state.account.accounts.map((entry) => entry.agent))
  // A machine older than the git name and e-mail of its report (BTN-1307) says only that both are set.
  const userOnly = about.gitUser && about.gitName === undefined && about.gitEmail === undefined
  // No cards with one machine: every project is its own.
  const card = cards.find((each) => each.id === page.id)
  const commits = card === undefined ? Object.keys(state.config.projects).length > 0 : hasProject(state, cards, card)
  const gitFact = (key: string, label: string, value: string | undefined) => {
    const unset = value === undefined
    return <ValueFact key={key} label={label} value={value ?? text.gitUnset} effect={unset ? text.gitUnsetTip : undefined} quiet={unset && !commits} />
  }
  const facts = [
    <Fact key="system" label={text.system}>
      <dd>{osLabel(about.os)}</dd>
      <dd className="machine-page__muted">{about.host}</dd>
    </Fact>,
    <Fact key="even-keel" label={text.evenKeel}>
      <dd className="machine-page__tags">
        <span>{about.evenKeel}</span>
        <BuildMark page={page} />
      </dd>
      {about.commit !== undefined && <dd className="machine-page__muted">{shortRef(about.commit)}</dd>}
    </Fact>,
    page.joinedAt !== null && !page.own && (
      <Fact key="joined" label={text.joined}>
        <dd>{formatAgo(new Date(page.joinedAt).toISOString(), now)}</dd>
      </Fact>
    ),
    <ValueFact key="node" label={text.node} value={about.node} effect={node.effect} />,
    <ValueFact key="git" label={text.git} value={about.git ?? t.machines.gitMissing} effect={about.git === null ? t.machines.gitMissingEffect : undefined} />,
    ...(about.git === null
      ? []
      : userOnly
        ? [<ValueFact key="git-user" label={text.gitUser} value={t.machines.gitUser} />]
        : [gitFact('git-name', text.gitName, about.gitName), gitFact('git-email', text.gitEmail, about.gitEmail)]),
  ].filter((fact) => fact !== false)
  // The agents fill the rest of their row: no hole is left at its end.
  const rest = 3 - (facts.length % 3)
  return (
    <Card title={text.report} titleId="machine-report">
      <FactList>
        {facts}
        <Fact label={text.agents} tone={lacking.length > 0 ? 'warn' : 'ok'} className={`machine-page__fill machine-page__fill--${rest}`}>
          <dd className="machine-page__tags">
            {found.length === 0 && lacking.length === 0 && <span className="machine-page__muted">{text.agentsNone}</span>}
            {found.map(({ agent, version }) => (
              <span key={agent} className="tag">{`${agentName(agent)} ${version}`}</span>
            ))}
            {lacking.map((agent) => (
              <Tipped key={agent} tip={text.noCliTip(agentName(agent))} inline>
                <span className="chip chip--paused">{text.noCli(agentName(agent))}</span>
              </Tipped>
            ))}
          </dd>
        </Fact>
        {/* The folders of projects of a machine elsewhere are a card of their own (`MachineRootsCard`). */}
        {page.own && about.root !== null && (
          <Fact label={text.root} tone="ok" wide>
            <dd><bdi className="machine-page__path" dir="ltr">{about.root}</bdi></dd>
          </Fact>
        )}
      </FactList>
      <FoldSlot>
        {page.online && (about.git !== null || offersUpdate(page)) && (
          <div className="machine-page__report-actions">
            {about.git !== null && (
              <IdentityButton
                className="button button--small"
                label={about.gitUser ? text.gitChange : text.gitSet}
                machine={{ id: page.id, name: page.name, gitName: about.gitName, gitEmail: about.gitEmail }}
                onSaved={reload}
              />
            )}
            {offersUpdate(page) && <UpdateButton machine={page.id} reload={reload} />}
          </div>
        )}
      </FoldSlot>
    </Card>
  )
}

const agentName = (agent: string): string => t.account.agents[agent as keyof typeof t.account.agents] ?? agent

/** "Update" stands under the facts unless the band of a stuck update carries it, and not while an update is under way. */
const offersUpdate = (page: MachinePageView): boolean => page.build?.update === true && page.build.moving === undefined && page.about?.follow === undefined

/**
 * The quiet mark of another build on the hub's protocol by the Even Keel fact (BTN-1609): it works, the hub's build is
 * the tip; while it moves, the build it moves to; the hub's commit with its build cut off says that instead (BTN-2439).
 * Another protocol has its band at the page's top.
 */
export function BuildMark({ page }: { page: MachinePageView }) {
  const build = page.build
  if (build === undefined || build.gap !== 'build') return null
  const text = t.machinePage
  if (build.moving !== undefined) return <span className="tag">{text.moving(shortRef(build.moving))}</span>
  const hub = page.about?.commit !== undefined && build.hub.commit !== undefined ? shortRef(build.hub.commit) : (build.hub.evenKeel ?? page.hubVersion)
  const cut = page.about?.unfinished === true && page.about.commit === build.hub.commit
  return (
    <Tipped tip={cut ? text.unfinished : text.otherBuild(hub)} inline>
      <span className="tag">{cut ? text.unfinishedTag : text.otherBuildTag}</span>
    </Tipped>
  )
}

/** "Update" to the hub's build (BTN-1609): the answer is at once, the machine's restart comes after its lanes settle. */
function UpdateButton({ machine, reload }: { machine: string; reload: () => void | Promise<void> }) {
  const { send, sending, failure } = useCommand()
  const text = t.machinePage
  const update = async () => {
    if (await send('machines/update', { machine })) void reload()
  }
  return (
    <>
      <Tipped tip={text.updateTip} inline>
        <button type="button" className="button button--small" disabled={sending} onClick={() => void update()}>{text.update}</button>
      </Tipped>
      {failure !== null && <span role="alert" className="notice notice--error">{say(failure)}</span>}
    </>
  )
}

/** A fact of one value, framed as a warning when something follows from it: that is the value's tip. `quiet` — nothing waits for it yet: grey, no frame. */
function ValueFact({ label, value, effect, quiet = false }: { label: string; value: string; effect?: string | undefined; quiet?: boolean }) {
  return (
    <Fact label={label} tone={effect === undefined || quiet ? 'ok' : 'warn'}>
      <dd className={quiet ? 'machine-page__value machine-page__muted' : 'machine-page__value'}>
        {effect === undefined ? value : (
          <Tipped tip={effect} inline align="start">
            <span>{value}</span>
          </Tipped>
        )}
      </dd>
    </Fact>
  )
}

/** The projects whose pool has the machine: the folder there, whether it takes tasks, whether its packages are ready. */
function ProjectsCard({ page }: { page: MachinePageView }) {
  const text = t.machinePage
  return (
    <Card title={text.projects} titleId="machine-projects">
      {page.projects.length === 0 ? (
        <EmptyState>{text.projectsNone}</EmptyState>
      ) : (
        <ul className="machine-page__list machine-page__list--projects">
          {page.projects.map((each) => (
            <li key={each.project} className="machine-page__row machine-page__row--project">
              <span className="machine-page__main">
                <Link to={projectPath(each.project)} className="machine-page__name">
                  <ProjectLabel project={each.project} />
                </Link>
                <Tipped tip={text.folderTip} inline align="start">
                  <bdi className="machine-page__path" dir="ltr">
                    {each.folder}
                  </bdi>
                </Tipped>
              </span>
              {(!each.enabled || each.packagesBlocked) && (
                <span className="machine-page__marks">
                  {!each.enabled && <span className="tag machine-page__off">{text.disabled}</span>}
                  {each.packagesBlocked && (
                    <Tipped tip={each.packagesPause === null ? text.packagesBlocked : say(each.packagesPause)} inline align="end">
                      <span className="chip chip--paused">{text.packagesNotReady}</span>
                    </Tipped>
                  )}
                </span>
              )}
              {each.packagesBlocked && (
                <Link to={packagesPath(each.project)} className="button button--small">
                  {text.packagesOpen}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** The machine's sessions not finished: the lamp, the task, the agent and model as the model's tag; `landing` — `landingSessions`. */
export function SessionsCard({ page, landing = new Set() }: { page: Pick<MachinePageView, 'sessions'>; landing?: ReadonlySet<string> }) {
  const text = t.machinePage
  return (
    <Card title={text.sessions} titleId="machine-sessions">
      {page.sessions.length === 0 ? (
        <EmptyState>{text.sessionsNone}</EmptyState>
      ) : (
        <ul className="machine-page__list">
          {page.sessions.map((session) => (
            <li key={session.sessionId} className="machine-page__row">
              {landing.has(session.sessionId) ? <Lamp lamp="working" label={t.session.landing} /> : <Lamp lamp={session.lamp === 'finished' ? 'done' : session.lamp} />}
              <span className="machine-page__main">
                <span className="machine-page__name">{session.task ?? session.sessionId}</span>
                <bdi className="machine-page__path" dir="ltr">
                  {session.cwd}
                </bdi>
              </span>
              <RunLabelTag run={{ provider: session.agent, model: session.model == null || session.model === '' ? null : session.model, effort: null }} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
