import { useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, ProjectCheck, RepoBranches, SourceRead } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { projectPath } from '../state.js'
import { Segmented } from '../stats/common.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { Glide } from '../ui/Glide.js'
import { BranchIcon, ClonesIcon, PlusIcon } from '../ui/icons.js'
import { BranchField, branchStrip } from './BranchField.js'
import { NoticeFixButton } from './FixButtons.js'
import type { GitServer } from './gitServer.js'
import { GitServerField } from './GitServerField.js'
import { repoSpot, type Spot } from './projectGaps.js'
import { cloneTyped, folderView, pathTyped, type WizardFields } from './projectWizard.js'
import { presentRoots, separatorOf, type WizardMachine } from './machinePicks.js'
import { RefusalWords } from './RefusalWords.js'
import { isRemoteRefusal } from './remoteRefusal.js'
import { AddFolderHelp, ProjectsDir, RootSelect } from './RootSelect.js'
import { FieldHead, Row } from './settingsParts.js'
import { AlsoMachinesBlock, MainMachineBlock, type MachinesBlockProps } from './WizardMachines.js'
import { stepPath } from './setupSteps.js'
import { Status } from './TrackerFields.js'
import { trustTexts } from '../i18n/trust.js'
import { heldAnswer } from './wizard.js'

/** Not `autoFocus`: its scroll into view cancels the place the browser's Back returns to. */
const focusInPlace = (field: HTMLElement | null) => field?.focus({ preventScroll: true })

/**
 * "Make it a repository" under a folder without one, "Make the first commit" under a repository without commits
 * (BTN-731): the service makes the draft's branch born, and the folder is checked again.
 */
function MakeRepository({ repo, branch, exists, onMade }: { repo: string; branch: string; exists: boolean; onMade: () => void }) {
  const { send, sending, failure } = useCommand()
  const make = async () => {
    if (await send('git/init', { repo, branch })) onMade()
  }
  return (
    <div className="project-add__init">
      <button type="button" className="button button--small" disabled={sending} onClick={() => void make()}>
        {exists ? t.wizard.firstCommit : t.wizard.makeRepo}
      </button>
      {failure !== null && (
        <p className="notice notice--error">
          {say(failure)} <NoticeFixButton project={null} notice={failure} onFixed={() => void make()} />
        </p>
      )}
    </div>
  )
}

/** What git on the service's machine allows (BTN-1048): no git — no repository. */
export function gitReadiness(state: EvenKeelState): { missing: boolean } {
  return { missing: state.git?.version === null }
}

/** The switch "In a git repository / Without git"; without git the greyed first says why in its tip (BTN-1937). */
export function modeOptions(missing: boolean): [WizardMode, string, string?][] {
  return [
    ['git', t.wizard.modeGit, missing ? t.creation.gitBlocked : undefined],
    ['plain', t.wizard.modePlain],
  ]
}

type WizardMode = 'git' | 'plain'

/**
 * No git on the service's machine while a git repository is still chosen, which cannot work: an error with the way to
 * the setup's Git step. With "Without git" chosen nothing is wrong and nothing is said (BTN-1937).
 */
export function GitMissingGate({ missing, git }: { missing: boolean; git: boolean }) {
  if (!missing || !git) return null
  return (
    <span className="project-add__gate">
      <Status>{t.creation.gitMissing}</Status>
      <Link className="button button--small" to={stepPath('git')}>
        {t.creation.gitSetup}
      </Link>
    </span>
  )
}

interface RepoStepProps {
  state: EvenKeelState
  fields: WizardFields
  set: (change: Partial<WizardFields>) => void
  /** The check of the folder's own fields, held while another field is checked again. */
  repoCheck: ProjectCheck | null
  /** A check of the folder's fields is due or running: `repoCheck` is not theirs yet. */
  repoPending: boolean
  current: string | null
  branches: RepoBranches | null
  branchShown: boolean
  badBranch: boolean
  onBranchOpen: () => void
  onRecheck: () => void
  /**
   * The blocks "Machine" over the field and "Also on machines" under it (BTN-1297, BTN-2092); `null` — hidden: no git,
   * or the hub has no machine elsewhere.
   */
  block: Pick<MachinesBlockProps, 'machines' | 'main' | 'remote' | 'hubName' | 'probes'> | null
  /** What a blank field says under itself after a press of "Add". */
  lacks: Partial<Record<Spot, string>>
  /** The block "Git server" under the machines (BTN-2728); `null` — nothing to do about the server. */
  server: { server: GitServer; from: string } | null
}

/**
 * The wizard's "Repository" block (BTN-1093): how tasks work, then for git one field "Folder or repository address" the
 * service reads itself — an address is a clone, a repository's top the checkout already there, a folder without git a
 * new repository in it, a path not there one made, a bare name a new folder in Even Keel's projects folder — with one
 * line under it saying how it was read. A clone has its own folder line under the branch; a project without git only
 * the folder line. Git that does not start closes git, with the way to the setup's Git step.
 */
export function RepoStep({ state, fields, set, repoCheck, repoPending, current, branches, branchShown, badBranch, onBranchOpen, onRecheck, block, lacks, server }: RepoStepProps) {
  const ready = gitReadiness(state)
  // The lines under the field hold the last answer, dimmed, while the next letters are checked; the other mode's is not theirs.
  const last = useRef<{ git: boolean; check: ProjectCheck } | null>(null)
  if (repoCheck !== null) last.current = { git: fields.git, check: repoCheck }
  const { answer, stale } = heldAnswer(repoCheck, last.current?.git === fields.git ? last.current.check : null, repoPending)
  const repo = answer?.repo ?? null
  const refusal = repo?.notice ?? null
  const remoteRefused = isRemoteRefusal(refusal)
  const clone = cloneTyped(fields)
  const read = fields.git ? (repo?.read ?? null) : null
  // A main machine elsewhere (BTN-2092): the field is read in its way of writing paths; the hub's "Make the first commit" is not its.
  const away = block !== null && !block.main.own ? block.main : undefined
  // A refusal stands under its field: a clone's folder, the branch, else the one field.
  const spot = refusal === null ? null : repoSpot(fields, repo!)
  const folderRefusal = spot === 'folder'
  const branchLine = !branchShown && (
    <ReadRow caption={t.wizard.mainBranch}>
      <bdi className="project-add__path">{fields.branch || current || 'main'}</bdi>{' '}
      <button type="button" className="link-button" onClick={onBranchOpen}>
        [{t.wizard.changeBranch}]
      </button>
    </ReadRow>
  )
  // A clone's field offers its remote's branches and says which one the clone takes, never a move of a checkout (BTN-1096).
  const remote = clone && !remoteRefused ? repo?.remoteBranches : undefined
  const branchSays: StripLine | null = badBranch ? { tone: 'error', text: say(repoCheck!.repo.notice!) } : branchStrip(clone ? null : branches, remote, fields.branch)
  const branchRow = fields.git && branchShown && (
    <Row
      className="settings__field"
      label={t.settings.branch}
      hint={t.settings.branchHint}
      htmlFor="wizard-branch"
      control={<BranchField id="wizard-branch" value={fields.branch} repo={clone ? null : branches} remote={remote} placeholder={current ?? 'main'} invalid={badBranch} onChange={(branch) => set({ branch })} line={branchSays} />}
    />
  )
  return (
    <>
      <Row
        className="settings__field project-add__pick"
        label={t.wizard.mode}
        hint={t.wizard.modeHints[fields.git ? 'git' : 'plain']}
        control={
          <Segmented
            label={t.wizard.mode}
            options={modeOptions(ready.missing)}
            value={fields.git ? 'git' : 'plain'}
            blocked={ready.missing ? ['git'] : []}
            onChange={(mode) => set({ git: mode === 'git' })}
          />
        }
      >
        <Glide>
          <GitMissingGate missing={ready.missing} git={fields.git} />
        </Glide>
      </Row>
      {block !== null && <MainMachineBlock state={state} fields={fields} set={set} machines={block.machines} main={block.main} />}
      {fields.git && (
        <div className="settings__field">
          <FieldHead label={t.creation.target} hint={t.creation.targetHint} htmlFor="wizard-target" />
          <input
            id="wizard-target"
            className="settings__text settings__text--mono"
            autoComplete="off"
            spellCheck={false}
            ref={focusInPlace}
            value={fields.target}
            placeholder={t.creation.targetPlaceholder(away?.os?.split(' ')[0] ?? state.platform)}
            aria-invalid={(spot === 'target' && !stale) || lacks.target !== undefined || undefined}
            onChange={(event) => set({ target: event.target.value })}
          />
          <Glide stale={stale}>
            {lacks.target !== undefined && <Status>{lacks.target}</Status>}
            {read !== null && spot !== 'target' && <ReadLine read={read} repo={repo!} current={current} branchLine={branchLine} />}
            {spot === 'target' && (remoteRefused ? <GitRefusal refusal={refusal!} /> : <TargetRefusal refusal={refusal} set={set} onRecheck={onRecheck} />)}
            {refusal?.code === 'wizard.noCommits' && repo?.root != null && away === undefined && <MakeRepository repo={repo.root} branch={fields.branch.trim()} exists onMade={onRecheck} />}
          </Glide>
        </div>
      )}
      <Glide className="glide--wide">{branchRow}</Glide>
      <Glide className="glide--wide">
        {(!fields.git || clone) && <FolderLine state={state} fields={fields} set={set} repo={repoCheck?.repo ?? null} pending={repoPending} hideRefusal={fields.git && !folderRefusal} away={away} onRecheck={onRecheck} lack={lacks.folder} />}
      </Glide>
      <Glide className="glide--wide">
        {block !== null && block.remote !== null && <AlsoMachinesBlock state={state} fields={fields} set={set} machines={block.machines} hubName={block.hubName} probes={block.probes} lack={lacks.machine} />}
      </Glide>
      <Glide className="glide--wide">
        {server !== null && (
          <GitServerField server={server.server} from={server.from} spare={false} address={fields.serverAddress} onAddress={(serverAddress) => set({ serverAddress })} wizard={{ blank: lacks.server !== undefined }} />
        )}
      </Glide>
      <Glide className="glide--wide" stale={stale}>
        {answer?.trusted === false && <Status plain>{trustTexts().pending}</Status>}
        {answer?.trusted === true && <Status ok>{t.wizard.trusted}</Status>}
      </Glide>
    </>
  )
}

/** A captioned row of the read line: the caption as a fact's label, the value beside it. */
function ReadRow({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <span className="project-add__read-row">
      <span className="project-add__read-caption">{caption}</span>
      <span>{children}</span>
    </span>
  )
}

/**
 * How the one field was read (BTN-1093), with an icon: what Even Keel makes of it as the head, a state such as "empty" as
 * a tag beside it, and the remote, the folder and the main branch as captioned rows under it (BTN-1380). A folder that
 * holds files warns of the first commit under it.
 */
export function ReadLine({ read, repo, current, branchLine }: { read: SourceRead; repo: ProjectCheck['repo']; current: string | null; branchLine: ReactNode }) {
  const reads = t.creation.reads
  const holds = read.as === 'here' && repo.place?.state === 'filled' ? repo.place.holds : undefined
  const line = (icon: ReactNode, words: string, tag: string | null, rows: ReactNode) => (
    <div className="project-add__read">
      <span className="project-add__read-icon">{icon}</span>
      <span className="project-add__read-body">
        <span className="project-add__read-head">
          {words}
          {tag !== null && <span className="tag">{tag}</span>}
        </span>
        {rows}
      </span>
    </div>
  )
  switch (read.as) {
    case 'clone':
      // The remote answers before the place does: until then the line waits.
      if (repo.place === undefined) return null
      return current === null ? line(<ClonesIcon />, reads.clone(read.host), reads.cloneEmpty, null) : line(<ClonesIcon />, reads.clone(read.host), null, branchLine)
    case 'existing':
      return line(
        <BranchIcon />,
        reads.existing,
        read.remote === null ? reads.noRemote : null,
        <>
          {read.remote !== null && (
            <ReadRow caption={reads.remote}>
              {read.remote.name} <bdi className="project-add__path">{read.remote.url}</bdi>
            </ReadRow>
          )}
          {branchLine}
        </>,
      )
    case 'here':
      return (
        <>
          {line(<PlusIcon />, reads.here, holds === undefined ? reads.empty : null, branchLine)}
          {holds !== undefined && <p className="project-add__open">{t.creation.firstCommit(holds.files, holds.bytes, holds.capped)}</p>}
        </>
      )
    case 'make':
    case 'name':
      return line(
        <PlusIcon />,
        reads[read.as],
        null,
        <>
          {repo.root !== null && (
            <ReadRow caption={reads.folder}>
              <bdi className="project-add__path">{repo.root}</bdi>
            </ReadRow>
          )}
          {branchLine}
        </>,
      )
  }
}

/** A refusal of git in one line under its field; its own words behind a question mark, a command to run under it. */
function GitRefusal({ refusal }: { refusal: Notice }) {
  return (
    <Status>
      <RefusalWords refusal={refusal} />
    </Status>
  )
}

/**
 * The one field's refusal: a subfolder offers its repository's top; git without a name and e-mail "Set them", a dialog
 * over the wizard (BTN-1094) after whose save the field is checked again with all typed kept.
 */
function TargetRefusal({ refusal, set, onRecheck }: { refusal: Notice | null; set: (change: Partial<WizardFields>) => void; onRecheck: () => void }) {
  if (refusal === null) return null
  if (refusal.code === 'wizard.notRepo') return <GitRefusal refusal={refusal} />
  // The command is run outside the page: the field has not changed, so only a button asks git again.
  if (refusal.code === 'wizard.untrustedRepo') {
    return (
      <>
        <GitRefusal refusal={refusal} />
        <button type="button" className="link-button project-add__other" onClick={onRecheck}>
          {t.wizard.checkAgain}
        </button>
      </>
    )
  }
  if (refusal.code === 'wizard.insideRepo') {
    const root = refusal.params.root
    return (
      <span className="project-add__gate">
        <Status>{say(refusal)}</Status>
        <button type="button" className="button button--small" onClick={() => set({ target: root })}>
          {t.creation.takeRoot}
        </button>
      </span>
    )
  }
  if (refusal.code === 'git.noIdentity') {
    return (
      <span className="project-add__gate">
        <Status>{say(refusal)}</Status>
        <NoticeFixButton project={null} notice={refusal} onFixed={onRecheck} />
      </span>
    )
  }
  return <Refusal refusal={refusal} onRecheck={onRecheck} />
}

function Refusal({ refusal, onRecheck }: { refusal: ProjectCheck['repo']['notice']; onRecheck: () => void }) {
  if (refusal === null) return null
  const taken = refusal.code === 'wizard.repoTaken' || refusal.code === 'wizard.folderTaken'
  return (
    <>
      <Status>
        {say(refusal)}
        {taken && (
          <>
            {' '}
            <Link to={projectPath(refusal.params.project)}>{t.wizard.openProject}</Link>
          </>
        )}
      </Status>
      <AddFolderHelp notice={refusal} onRecheck={onRecheck} />
    </>
  )
}

/**
 * The folder of a clone or a project without git: Even Keel's projects folder and a name in it, the suggested one while
 * it is blank, or a full path behind "another folder…"; under it what the folder is now. On a main machine elsewhere
 * (`away`) the folder of projects is that machine's, a pick where it has several (BTN-2126).
 */
function FolderLine({
  state,
  fields,
  set,
  repo,
  pending,
  hideRefusal,
  away,
  onRecheck,
  lack,
}: {
  state: EvenKeelState
  fields: WizardFields
  set: (change: Partial<WizardFields>) => void
  repo: ProjectCheck['repo'] | null
  pending: boolean
  hideRefusal: boolean
  away: WizardMachine | undefined
  onRecheck: () => void
  /** A full path asked for and left blank, once "Add" was pressed. */
  lack: string | undefined
}) {
  const place = repo?.place
  const refusal = hideRefusal ? null : (repo?.notice ?? null)
  const hint = !fields.other ? t.creation.folderHint : !fields.git ? t.creation.folderOtherHintPlain : t.creation.folderOtherHint
  const typed = pathTyped(fields)
  const clone = cloneTyped(fields)
  // The projects folder stays in front of the name while a refused name has no place.
  const lastDir = useRef<string | null>(null)
  if (place?.dir != null) lastDir.current = place.dir
  // The address a clone's place was last answered for: erasing the name keeps the block while it is checked again.
  const address = fields.target.trim()
  const heard = useRef<string | null>(null)
  if (place !== undefined && clone) heard.current = address
  const view = folderView(fields, { answer: place !== undefined || refusal !== null, remoteHeard: heard.current === address, pending })
  if (!view.shown) return null
  const holds = fields.git && place?.state === 'filled' ? place.holds : undefined
  // The folder's state glued under it; what the first commit takes in stays a paragraph of its own under the field.
  const stripLine: StripLine | null = lack !== undefined
    ? { tone: 'error', text: lack }
    : view.note === 'checking'
      ? { tone: 'plain', text: t.wizard.checking }
      : place === undefined || refusal !== null
        ? null
        : place.existing !== undefined
          ? { tone: 'plain', text: t.creation.cloneThere(place.existing) }
          : holds !== undefined
            ? null
            : { tone: 'ok', text: t.creation.states[place.state] }
  const dir = typed ? null : (place?.dir ?? lastDir.current)
  const separator = away !== undefined && dir !== null ? separatorOf(dir) : dir !== null && !dir.includes('\\') ? '/' : state.platform === 'win32' ? '\\' : '/'
  return (
    <div className="settings__field">
      <FieldHead label={t.creation.folder} hint={hint} htmlFor="wizard-folder" />
      <FieldStrip line={stripLine} wide>
      {typed ? (
        <input
          id="wizard-folder"
          className="settings__text settings__text--mono"
          autoComplete="off"
          spellCheck={false}
          value={fields.repo}
          placeholder={t.creation.folderOtherPlaceholder}
          aria-invalid={refusal !== null || lack !== undefined || undefined}
          onChange={(event) => set({ repo: event.target.value })}
        />
      ) : (
        <span className="project-add__folder">
          {away !== undefined && presentRoots(away).length > 1 ? (
            <RootSelect place={away} picked={fields.mainRoot} onChange={(mainRoot) => set({ mainRoot })} />
          ) : (
            dir !== null && <ProjectsDir dir={dir} separator={separator} />
          )}
          <input
            id="wizard-folder"
            className="settings__text settings__text--mono project-add__name"
            autoComplete="off"
            spellCheck={false}
            value={fields.folder}
            placeholder={place?.name ?? (view.note === 'blank' ? t.creation.folderBlank(clone) : '')}
            aria-invalid={refusal !== null || undefined}
            onChange={(event) => set({ folder: event.target.value })}
          />
        </span>
      )}
      </FieldStrip>
      <button type="button" className="link-button project-add__other" onClick={() => set(typed ? { other: false } : { other: true })}>
        {typed ? t.creation.own : t.creation.other}
      </button>
      {place !== undefined && refusal === null && holds !== undefined && <p className="project-add__open">{t.creation.firstCommit(holds.files, holds.bytes, holds.capped)}</p>}
      {place?.existing !== undefined && refusal === null && (
        <button type="button" className="button button--small project-add__other" onClick={() => set({ target: place.existing!, other: false })}>
          {t.creation.takeIt}
        </button>
      )}
      <Refusal refusal={refusal} onRecheck={onRecheck} />
    </div>
  )
}
