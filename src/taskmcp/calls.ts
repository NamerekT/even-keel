import type { Queryable } from '../storage/database.js'
import { CreatedThenRefused, EditRefused, restoreFields, type TaskEditor, type TaskField, type TaskLink, type TaskUpload } from '../tracker/editor.js'
import { isLeaf, parseTaskId, type TextEdit, type TrackerTask } from '../tracker/model.js'
import type { Tracker } from '../tracker/source.js'
import { didNotAnswer } from '../tracker/link.js'
import { admits, isActive, ownsMilestone, requiredOn, sameName, type ChainRules } from '../chain/rules.js'
import { runProfile } from '../sessions/launch.js'
import { profileOf } from '../sessions/profiles.js'
import { sameRun, type TaskRun } from '../sessions/runs.js'
import { RunChange, type RunChangeDeps } from './run-change.js'
import { machinesLine, missingModelLine, runLine, type PoolMachine, type RunNames } from './run-machines.js'
import { Args, checkToolArgs } from './args.js'
import { cardText, entryNames, shut, type Shut } from './card-text.js'
import { TaskRetries, unsavedRetry, type Retry } from './retries.js'
import { Duplicates } from './duplicates.js'
import { componentMadeIn, componentToMake, makeComponent, newComponentArg, type ComponentPlan } from './components.js'
import { componentsLine, labelsLine, questionLabel, rolesLine, termsOf, vocabularyFor, type TrackerTerms } from './vocabulary.js'
import { labelsToMake, makeLabels, newLabelsArg, type NewLabel } from './labels.js'
import type { SessionFiles } from './files.js'
import { attachmentLines } from './downloads.js'
import { askUser, NOT_KEPT, type Unattended } from './ask-user.js'
import { KeptQuestions } from './kept-question.js'
import type { Language } from '../language.js'
import { ASK_USER_TOOL } from './asks.js'
import { HANDOFF_TOOL, type ToolFields } from './tools.js'
import type { HandoffNote, NoteRefusal } from '../chain/handoff-note.js'
import type { NoteWriter } from './carried.js'
import { handoffWrite } from './handoff.js'
import { historyText } from './history.js'
import { outsideWriting, writingAs } from '../tracker/author.js'
import { BLOCKING, componentName, crossesTrackers, crossRefusal, estimateArg, estimateOf, filesOf, labelName, LINKS, milestoneName, NO_BLOCKING, plannedTask, refusalText, statusName, type PlannedTask } from './fields.js'

export { refusalText }

/** Where a call came from: the project of the server's address and, for a chain session, its task. */
export interface TasksScope {
  /** The project's id; `null` — an address without one (a session started by hand): each call names its project. */
  project: string | null
  task: string | null
  /** The project chat whose session made the call, from the logbook's address (BTN-1890); absent — none named. */
  chat?: string
  /** The session's agent has no question tool of its own, so its address shows `ask_user` (BTN-2138). */
  asks?: true
  /**
   * The session's working folder as the call may use it (BTN-895, BTN-990): a chain session's worktree, otherwise the
   * repository of the project; absent — not known, nothing is attached or downloaded.
   */
  files?: SessionFiles
  /** The task's session that made the call, as the machine's gateway names it (`handoff_write`, BTN-1046). */
  writer?: NoteWriter
  /** The machine whose gateway carried the call to the hub (`HubMcp`); absent — the hub's own gateway. */
  machine?: string
}

/** A tracker of a project the tools serve (BTN-892): the project's own or one of its feeds. */
export interface TaskReader {
  /** What the tracker layer reads it by: the project's GUID or the feed's. */
  id: string
  /** The project it belongs to. */
  project: string
  /** The prefix of its task keys, in upper case. */
  prefix: string
}

export interface TasksDeps extends RunChangeDeps {
  db: Queryable
  /**
   * Runs `call` on the reader's tracker; throws when the tracker is off. `write` names a write (`create`, `update`,
   * `comment`): it runs while the tracker keeps answering, not under one read's timeout (BTN-929).
   */
  run<T>(reader: string, call: (tracker: Tracker) => Promise<T>, write?: string): Promise<T>
  /** The project's trackers, its own first, then its feeds. */
  readers(project: string): TaskReader[]
  /** The tracker the tools serve whose task keys carry this prefix, a project's or a feed's; `null` — none. */
  readerOfPrefix(prefix: string): TaskReader | null
  /** The key of the task that had this one in a tracker its project left (`FormerNames`); `null` — none had. */
  nowOf?(key: string): Promise<string | null>
  /** The chain rules the reader's tasks are judged by: the project's, or a feed's own (`feedRules`). */
  rulesOf(reader: string): ChainRules
  /** Whether the reader's project lets sessions make labels (BTN-2279); `null` — whether any project does. Absent — none does. */
  sessionLabels?(reader: string | null): boolean
  /** The same of components (BTN-2514). */
  sessionComponents?(reader: string | null): boolean
  /** `<Provider> | <model>` of the live session of the project's task; `null` — not known. */
  modelOf(project: string, task: string): string | null
  /** Keeps a session's handoff note (`writeHandoffNote`); absent — the hub keeps none (tests). */
  writeNote?(note: HandoffNote): Promise<NoteRefusal | null>
  /**
   * What the session of the project's task does instead of asking (`ask_user`) while unattended mode is on
   * (`unattendedSteps`, `src/chain/relay.ts`) and the language its question is put on the task in; `null` or absent —
   * the mode is off and it may ask.
   */
  unattended?(project: string | null, task: string): { steps: string; language: Language } | null
  /** The run of the project's task (`TaskRuns`), and its change; `null` — as the project says again. */
  runOf(project: string, task: string): TaskRun | undefined
  setRun(project: string, task: string, run: TaskRun | null): void
  /**
   * The models nearest the run's model when the project's account of its provider does not have it, by the list Even
   * Keel already keeps (`ModelCatalog.missing`, BTN-2042); `null` — it has, or no list is kept. Absent — never told.
   */
  missingModel?(project: string, task: string, run: TaskRun): string[] | null
  /**
   * The machines of the project's pool a run may be pinned to (BTN-1623): the pool's machines turned on and not revoked,
   * the own one of a project with none; absent — none, and a pin is refused.
   */
  poolMachines?(project: string): PoolMachine[]
  /** The hub's name of each machine it ever had, for a pin's line; absent — the ids. */
  machineNames?(): Record<string, string>
  /** The project's tasks changed: the chain reads them anew. */
  refresh(project: string): Promise<unknown>
  /** How long a write waits for that read before it answers (`REFRESH_WAIT_MS`; tests shorten it). */
  refreshWaitMs?: number
  /** The attachment size limit, bytes, read per call: the setting is live. */
  attachmentLimit(): number
  /**
   * The change of an outsider's text the tracker's last read for the chain gave (BTN-1147): the tools' own reads skip the
   * history (BTN-1125), so a text changed after its entry label is told by the chain's list; `undefined` — none known.
   */
  editedOf(reader: string, task: string): TextEdit | undefined
  /**
   * Whether a machine may reach the project's tasks (`HubMcp.inPool`, BTN-1573): asked of each call on `/tasks` without a
   * project that a machine carried; absent — every project.
   */
  inPool?(machine: string, project: string): Promise<boolean>
  /** A line of the service's log; absent — nothing is written (tests). */
  log?(line: string): void
  /** Runs a check later, the duplicate check of a repeated create (BTN-2171); absent — an unref'd timer. */
  later?(ms: number, check: () => Promise<void>): void
}

const LIST_LIMIT = 200
/**
 * A write is in the tracker before the project's read it starts, which may wait on a tracker or a machine (BTN-1884):
 * past this the write answers and the read goes on behind it, so a session never takes a write that went for a timeout.
 */
export const REFRESH_WAIT_MS = 5_000
const LINK_WORDS: Record<TaskLink, string> = { blocks: 'blocks', blockedBy: 'blocked by', relates: 'relates' }

/**
 * The five tools over a tracker's `TaskEditor` (BTN-768): short Markdown answers, names instead of ids, no deletes.
 * Neutral to the tracker: everything goes through the `src/tracker/` layer.
 */
export class TasksTools {
  private readonly retries: TaskRetries
  private readonly duplicates: Duplicates
  private readonly questions: KeptQuestions

  constructor(private readonly deps: TasksDeps) {
    this.retries = new TaskRetries(deps.db)
    this.duplicates = new Duplicates({
      run: (reader, call, write) => deps.run(reader, call, write),
      log: (line) => deps.log?.(line),
      later: deps.later ?? ((ms, check) => void setTimeout(() => void check(), ms).unref()),
    })
    this.questions = new KeptQuestions({
      run: (reader, call, write) => deps.run(reader, call, write),
      labelOf: async (tracker, reader) => questionLabel(await this.termsOf(tracker, reader)),
      log: (line) => deps.log?.(line),
    })
  }

  async call(name: string, raw: Record<string, unknown>, scope: TasksScope): Promise<string> {
    checkToolArgs(name, raw)
    // A tracker keeping its own history records the call's writes as the agent's of the session (BTN-1112).
    return writingAs({ by: 'agent', model: this.modelOf(scope) }, () => this.dispatch(name, new Args(raw), scope))
  }

  private async dispatch(name: string, args: Args, scope: TasksScope): Promise<string> {
    switch (name) {
      case 'tasks_list':
        return this.list(args, scope)
      case 'task_read':
        return this.read(args, scope)
      case 'tasks_create':
        return this.create(args, scope)
      case 'task_update':
        return this.update(args, scope)
      case 'task_comment':
        return this.comment(args, scope)
      case HANDOFF_TOOL:
        return handoffWrite(args.required('text'), scope, this.deps.writeNote)
      case ASK_USER_TOOL:
        return askUser(args.all(), scope, this.unattended(scope))
      default:
        throw new EditRefused(`there is no tool ${name}`)
    }
  }

  private unattended(scope: TasksScope): Unattended | null {
    const { project, task } = scope
    const on = task === null ? null : (this.deps.unattended?.(project, task) ?? null)
    if (task === null || on === null) return null
    return {
      steps: on.steps,
      keep: async (questions) => {
        // A fix or carry session has a name of its own in place of a task key: there is no task to keep the question on.
        if (parseTaskId(task.toUpperCase()) === null) return NOT_KEPT
        try {
          const { key, reader } = await this.taskOf(task.toUpperCase(), scope)
          const kept = await this.questions.keep(reader.id, key, questions, on.language, this.modelOf(scope))
          if (kept.comment) await this.refreshed(reader.project)
          return kept
        } catch (error) {
          this.deps.log?.(`tasks: ${task}: the question refused in unattended mode was not put on the task: ${refusalText(error)}`)
          return NOT_KEPT
        }
      },
    }
  }

  /**
   * The fields of a session's tools (BTN-895): a component where a tracker of its project keeps components, files where
   * one takes them, new labels where a project lets sessions make them. A session without a project names one per call: it
   * gets both, and new labels when any project lets it.
   */
  async fields(scope: TasksScope): Promise<ToolFields> {
    if (scope.project === null) return { components: true, attachments: true, newLabels: this.deps.sessionLabels?.(null) === true, newComponents: this.deps.sessionComponents?.(null) === true }
    const kept = await Promise.all(
      this.deps.readers(scope.project).map((reader) =>
        this.deps.run(reader.id, async ({ editor }) => ({
          components: editor?.components === true,
          attachments: editor?.files !== undefined,
          newLabels: editor?.createLabel !== undefined && this.deps.sessionLabels?.(reader.id) === true,
          newComponents: editor?.saveSessionComponent !== undefined && this.deps.sessionComponents?.(reader.id) === true,
        })).catch(() => null),
      ),
    )
    const some = (field: keyof ToolFields) => kept.some((each) => each?.[field] === true)
    return { components: some('components'), attachments: some('attachments'), newLabels: some('newLabels'), newComponents: some('newComponents') }
  }

  private async list(args: Args, scope: TasksScope): Promise<string> {
    const { readers } = await this.projectOf(args, scope)
    const statuses = args.texts('status').map((each) => each.trim().toLocaleLowerCase())
    const milestone = args.text('milestone')?.trim().toLocaleLowerCase()
    const label = args.text('label')?.trim().toLocaleLowerCase()
    const parent = args.text('parent')?.trim().toUpperCase()
    const words = args.text('text')?.trim().toLocaleLowerCase()
    const named = trackerArg(args, readers)
    const searched = named === null ? readers : [named]
    // One tracker down must not fail the rest; a quietly short list would lead to duplicates, so it is named.
    const answers = await Promise.allSettled(searched.map((reader) => this.deps.run(reader.id, async (tracker) => editorOf(tracker).list(reader.id))))
    const tasks = answers.flatMap((answer, index) => (answer.status === 'fulfilled' ? answer.value.map((task) => ({ task, reader: searched[index]! })) : []))
    const missed = answers.flatMap((answer, index) => (answer.status === 'rejected' ? [`${searched[index]!.prefix}: unreachable, not searched (${refusalText(answer.reason)})`] : []))
    if (searched.length === 1 && missed.length > 0) throw (answers[0] as PromiseRejectedResult).reason
    const matching = tasks.filter(({ task }) => {
      const status = task.status.name.toLocaleLowerCase()
      if (statuses.length === 0 ? task.status.category === 'Won' || task.status.category === 'Lost' : !statuses.includes('all') && !statuses.includes(status)) return false
      if (milestone !== undefined && task.milestone?.label.toLocaleLowerCase() !== milestone) return false
      if (label !== undefined && !task.labels.some((each) => each.toLocaleLowerCase() === label)) return false
      if (parent !== undefined && task.parent?.toUpperCase() !== parent) return false
      return words === undefined || task.title.toLocaleLowerCase().includes(words)
    })
    const found: TrackerTask[] = []
    const hidden = new Map<TaskReader, Record<Shut, number>>()
    for (const { task, reader } of matching) {
      const why = shut(this.deps.rulesOf(reader.id), task, (id) => this.deps.editedOf(reader.id, id))
      if (why === null) {
        found.push(task)
        continue
      }
      const counts = hidden.get(reader) ?? { unlabelled: 0, changed: 0 }
      counts[why] += 1
      hidden.set(reader, counts)
    }
    const lines = found.length === 0 ? ['No tasks.'] : found.slice(0, LIST_LIMIT).map((task) => taskLine(task))
    if (found.length > LIST_LIMIT) lines.push(`… ${found.length - LIST_LIMIT} more; narrow the filter`)
    // Counted, so that a session neither files a duplicate blindly nor misses what to ask a person about.
    const issues = (count: number) => `${count} ${count === 1 ? 'issue' : 'issues'} opened by outsiders hidden`
    const shutLines = [...hidden].flatMap(([reader, { unlabelled, changed }]) => [
      ...(unlabelled === 0 ? [] : [`${reader.prefix}: ${issues(unlabelled)}, without an entry label (${entryNames(this.deps.rulesOf(reader.id))}): a person lets one in by putting it on`]),
      ...(changed === 0 ? [] : [`${reader.prefix}: ${issues(changed)}, ${changed === 1 ? 'its text' : 'their texts'} changed after ${changed === 1 ? 'its' : 'their'} entry label: a person lets ${changed === 1 ? 'it' : 'one'} in again with "Into the chain" on the page`]),
    ])
    // A chain session has the labels in its prompt; a session started by hand learns them here (BTN-2279).
    const labels = scope.task === null ? await this.labelLines(searched) : []
    // So do the machines by system (BTN-2512); the trackers of one call are of one project, or each says whose they are.
    const projects = scope.task === null ? [...new Set(searched.map((reader) => reader.project))] : []
    const machines = projects.flatMap((project) => machinesLine(this.deps.poolMachines?.(project) ?? []) ?? [])
    return [...lines, ...shutLines, ...missed, ...labels, ...new Set(machines)].join('\n')
  }

  /** Each tracker's labels with their meanings and its components; one whose vocabulary did not read is left out. */
  private async labelLines(readers: readonly TaskReader[]): Promise<string[]> {
    const lines = await Promise.all(
      readers.map((reader) =>
        this.deps.run(reader.id, async (tracker) => {
          const terms = await this.termsOf(tracker, reader.id, reader.project)
          return [labelsLine(terms), componentsLine(terms)]
        }).catch(() => []),
      ),
    )
    return lines.flatMap((each, index) => each.flatMap((line) => (line === null ? [] : [`${readers[index]!.prefix} ${line}`])))
  }

  private async read(args: Args, scope: TasksScope): Promise<string> {
    const { key, reader } = await this.taskOf(args.required('key').trim().toUpperCase(), scope)
    const rules = this.deps.rulesOf(reader.id)
    const { card, rev, terms, files, why } = await this.deps.run(reader.id, async (tracker) => {
      const editor = editorOf(tracker)
      if (tracker.card === undefined) throw new EditRefused('this tracker gives no task cards')
      // The roles line helps, the card is the answer: a vocabulary that did not read only leaves the line out.
      const [card, rev, terms] = await Promise.all([tracker.card(key), editor.revision(key), this.termsOf(tracker, reader.id, reader.project).catch(() => null)])
      const why = shut(rules, card, (id) => this.deps.editedOf(reader.id, id))
      // A shut card's files are the outsider's too: none is downloaded.
      const files = why !== null ? [] : await attachmentLines(card.id, card.attachments, tracker, scope.files?.downloads ?? null, this.deps.attachmentLimit())
      return { card, rev, terms, files, why }
    })
    const run = this.deps.runOf(reader.project, key)
    const shutBy = why === null ? null : { why, labels: why === 'unlabelled' ? entryNames(rules) : requiredOn(rules, card).join(', ') }
    const text = cardText(card, rev, args.flag('comments'), terms === null ? null : rolesLine(terms), files, run === undefined ? null : this.runText(reader.project, run), shutBy)
    return args.flag('history') ? `${text}\n\n${historyText(card, this.runNames(reader.project))}` : text
  }

  private async create(args: Args, scope: TasksScope): Promise<string> {
    const { readers, named } = await this.projectOf(args, scope)
    // A blocker lives with the task it holds: by default the tracker of the session's task.
    const own = scope.task === null ? undefined : readers.find((each) => each.prefix === parseTaskId(scope.task!.toUpperCase())?.project)
    const reader = trackerArg(args, readers) ?? named ?? own ?? readers[0]!
    const project = reader.id
    const items = args.objects('tasks')
    const retryKey = args.text('retry')
    const offered = newLabelsArg(args)
    const component = newComponentArg(args)
    // The tasks left without a component, in a project that has them (BTN-2514).
    let bare: string[] = []
    // What the batch has created, for the answer when the tracker breaks the call off.
    let made: () => string[] = () => []
    const batch = async (tracker: Tracker): Promise<CreatedTask[]> => {
      const editor = editorOf(tracker)
      const terms = await this.termsOf(tracker, project, reader.project)
      const fresh = offered.length === 0 ? [] : labelsToMake(offered, items.flatMap((item) => item.texts('labels')), vocabularyFor(terms), terms.newLabels)
      const used = items.flatMap((item) => item.text('component') ?? [])
      const newOne = componentToMake(component, used, terms, this.deps.poolMachines?.(reader.project) ?? [])
      const planned = items.map((item, index) => plannedTask(item, index, items.length, terms, reader.prefix, fresh, newOne))
      const runs = await this.plannedRuns(reader.project, planned)
      // Every file is read before anything is created: a refused path refuses the whole batch.
      const uploads = await Promise.all(
        planned.map((each) => (each.attach.length === 0 ? [] : this.uploads(each.attach, scope))),
      )
      for (const files of uploads) if (files.length > 0) await editor.files?.check?.(null, files)
      const run = async (retry: Retry): Promise<CreatedTask[]> => {
        const refOf = (ref: string) => (ref.startsWith('#') ? retry.ids[Number(ref.slice(1)) - 1]! : ref.toUpperCase())
        const notes = planned.map((): string[] => [])
        const noted = (index: number) => (notes[index]!.length === 0 ? '' : ` (${notes[index]!.join('; ')})`)
        const created = () => planned.flatMap((each, index): CreatedTask[] => (retry.ids[index] === undefined ? [] : [{ id: retry.ids[index], text: `${each.draft.title}${noted(index)}` }]))
        const done = () => created().map((each) => `${each.id} ${each.text}`)
        made = done
        if (planned.some((_, index) => retry.ids[index] === undefined)) {
          await makeLabels(editor, project, fresh)
          await makeComponent(editor, project, newOne)
          const taker = planned.findIndex((each) => newOne !== null && sameName(each.draft.component ?? '', newOne.name))
          if (newOne !== null && taker >= 0) notes[taker]!.push(componentMadeIn(newOne))
        }
        try {
          for (const [index, each] of planned.entries()) {
            if (retry.ids[index] !== undefined) continue
            const draft = { ...each.draft, parent: each.draft.parent === null ? null : refOf(each.draft.parent) }
            const started = retry.started?.at === index ? retry.started.marker : undefined
            const marker = started ?? editor.markers?.make()
            if (marker !== undefined && started === undefined) {
              try {
                await retry.start(index, marker)
              } catch (error) {
                throw new EditRefused(`${createdSoFar(done())}retry progress was not saved before task ${index + 1}: ${refusalText(error)}. A repeat with the same retry creates the rest`)
              }
            }
            let fresh = false
            try {
              // Before the task: a profile refused by now leaves no task without its run.
              const { run, notes: said } = (await runs[index]?.after(undefined)) ?? { run: null, notes: [] }
              const found = started === undefined || editor.markers === undefined ? null : await editor.markers.find(project, started)
              if (found === null) {
                retry.ids[index] = await editor.create(project, draft, notes[index], marker)
                fresh = true
                if (started !== undefined && editor.markers?.all !== undefined) {
                  this.duplicates.recreated({ reader: project, id: retry.ids[index], marker: started, title: draft.title, retry: retryKey! })
                }
              } else {
                await restoreFields(editor, found, draft)
                notes[index]!.push('found in the tracker after an interrupted call')
                retry.ids[index] = found
              }
              if (run !== null) {
                this.deps.setRun(reader.project, retry.ids[index]!, run)
                await editor.noteRun?.(retry.ids[index]!, null, run)
                notes[index]!.push(`run ${this.runText(reader.project, run)}`, ...said, ...this.modelWarning(reader.project, retry.ids[index]!, run))
              }
              notes[index]!.push(...(runs[index]?.modelNote(retry.ids[index]!) ?? []))
            } catch (error) {
              // The tracker took the task and refused only the rest of it: it is created, and a repeat must skip it (BTN-1166).
              if (error instanceof CreatedThenRefused && retry.ids[index] === undefined) {
                retry.ids[index] = error.id
                // An unsaved id is still found by its marker on a repeat; the refusal below says the task exists either way.
                await retry.save().catch(() => undefined)
              }
              throw new EditRefused(`${createdSoFar(done())}task ${index + 1} was refused: ${refusalText(error)}. A repeat with the same retry creates only the rest`)
            }
            try {
              await retry.save()
            } catch (error) {
              const after = marker === undefined ? 'Check the created tasks in the tracker before repeating; an unsaved task may be duplicated' : 'A repeat with the same retry finds the unsaved task in the tracker by its marker'
              throw new EditRefused(`${createdSoFar(done())}retry progress was not saved: ${refusalText(error)}. ${after}`)
            }
            // After the save: a repeat skips the task, so its files are never attached twice.
            const files = uploads[index]!
            if (fresh && files.length > 0) {
              try {
                await editor.files!.attach(retry.ids[index]!, files, notes[index])
                notes[index]!.push(`attached ${files.map((file) => file.name).join(', ')}`)
              } catch (error) {
                throw new EditRefused(`${createdSoFar(done())}the files of ${retry.ids[index]} were refused: ${refusalText(error)}. Attach them with task_update`)
              }
            }
          }
          for (const [index, each] of planned.entries()) {
            for (const link of LINKS) {
              for (const ref of each.links[link]) {
                try {
                  await editor.link(retry.ids[index]!, refOf(ref), link, true)
                } catch (error) {
                  throw new EditRefused(`${createdSoFar(done())}the link ${retry.ids[index]} ${LINK_WORDS[link]} ${refOf(ref)} was refused: ${refusalText(error)}. Fix the links with task_update`)
                }
              }
            }
          }
        } finally {
          await this.refreshed(reader.project)
        }
        if (terms.components !== null && (terms.components.length > 0 || newOne !== null)) {
          bare = planned.flatMap((each, index) => (each.draft.component == null ? [retry.ids[index]!] : []))
        }
        return created()
      }
      return retryKey === undefined ? run(unsavedRetry()) : this.retries.run(project, retryKey, run)
    }
    // The batch's own failures say what was created; anything else is the tracker breaking the call off (BTN-929).
    let failed: unknown
    try {
      const created = await this.deps.run(project, (tracker) => batch(tracker).catch((error: unknown) => {
        failed = error
        throw error
      }), 'create')
      const lines = await this.createdLines(project, created)
      return bare.length === 0 ? lines : `${lines}\nno component: ${bare.join(', ')} — set the one that fits with task_update, or leave it`
    } catch (error) {
      if (error === failed || error instanceof EditRefused) throw error
      const soFar = made()
      const after = retryKey === undefined ? 'read tasks_list before repeating, and pass retry next time' : 'repeat with the same retry, it creates only the rest'
      throw new EditRefused(`${soFar.length === 0 ? 'The call' : `Created ${soFar.join(', ')}; then the call`} broke off: ${refusalText(error)}. More of the batch may be in the tracker: ${after}`)
    }
  }

  /**
   * The answer of `tasks_create` (BTN-2133): each task's status as the tracker holds it now, so a session never guesses
   * what the default was. A read of its own after the write: the tasks exist, so its failure only leaves the status out.
   */
  private async createdLines(reader: string, created: readonly CreatedTask[]): Promise<string> {
    const read = await this.deps.run(reader, (tracker) => tracker.tasks(created.map((each) => each.id))).catch(() => [])
    const tasks = new Map(read.map((task) => [task.id, task]))
    const rules = this.deps.rulesOf(reader)
    return created.map(({ id, text }) => {
      const task = tasks.get(id)
      if (task === undefined) return `${id} · status not read, see tasks_list · ${text}`
      const taken = isLeaf(task) && isActive(rules, task.status) && admits(rules, task) && ownsMilestone(rules, task)
      return taskLine({ ...task, title: text }, taken ? ' (in the chain)' : '')
    }).join('\n')
  }

  private async update(args: Args, scope: TasksScope): Promise<string> {
    const keys = keysArg(args)
    const several = keys.length > 1
    const base: TaskField[] = []
    const title = args.text('title')
    if (title !== undefined) base.push({ field: 'title', to: title })
    const priority = args.priority('priority')
    if (priority !== undefined) base.push({ field: 'priority', to: priority })
    const parent = args.nullable('parent')
    if (parent !== undefined) base.push({ field: 'parent', to: parent === null ? null : parent.trim().toUpperCase() })
    const labels = args.change('labels')
    const offered = newLabelsArg(args)
    const links = Object.fromEntries(LINKS.map((link) => [link, args.change(link)])) as Record<TaskLink, { add: string[]; remove: string[] }>
    const patches = args.patches('replace')
    const append = args.text('append') ?? null
    const whole = args.text('description')
    const rev = args.integer('rev')
    const estimate = estimateArg(args)
    const run = args.run('run')
    const component = args.nullable('component')
    const newComponent = newComponentArg(args)
    const attach = args.texts('attach')
    const status = args.text('status')
    const milestone = args.nullable('milestone')
    if (whole !== undefined && (patches.length > 0 || append !== null)) throw new EditRefused('pass either "description" or "replace"/"append", not both')
    if (whole !== undefined && rev === undefined) throw new EditRefused('a whole "description" needs "rev", the description revision task_read shows; a patch with "replace" needs none')
    if (several && (title !== undefined || whole !== undefined || patches.length > 0 || append !== null)) {
      throw new EditRefused('"title", "replace", "append" and "description" are the text of one task: they go one task a call; "keys" takes the fields, labels and links')
    }
    // A key no tracker of the project gives is that task's line; the rest of the batch goes on.
    const lines: (string | undefined)[] = keys.map(() => undefined)
    const groups = new Map<string, { reader: TaskReader; at: number[] }>()
    for (const [index, given] of keys.entries()) {
      try {
        const { key, reader } = await this.taskOf(given, scope)
        keys[index] = key
        const group = groups.get(reader.id) ?? { reader, at: [] }
        group.at.push(index)
        groups.set(reader.id, group)
      } catch (error) {
        if (!several) throw error
        lines[index] = refusalText(error)
      }
    }
    const others = [...(parent === undefined || parent === null ? [] : [parent]), ...LINKS.flatMap((link) => [...links[link].add, ...links[link].remove])].map((each) => each.trim().toUpperCase())
    for (const { reader } of groups.values()) {
      const foreign = others.find((each) => crossesTrackers(each, reader.prefix))
      if (foreign !== undefined) throw new EditRefused(crossRefusal(foreign))
    }
    /** Everything checked against the tracker's names and the files read: nothing is written yet. */
    const prepare = async (tracker: Tracker, reader: TaskReader): Promise<UpdatePlan> => {
      const editor = editorOf(tracker)
      const terms = await this.termsOf(tracker, reader.id, reader.project)
      if (!terms.blocking && BLOCKING.some((link) => links[link].add.length > 0)) throw new EditRefused(NO_BLOCKING)
      // A link kind the tracker does not keep (GitHub, Forgejo: "relates") refuses before anything is written (BTN-930).
      const kept = editor.linkTypes ?? LINKS
      const unsupported = LINKS.find((link) => (links[link].add.length > 0 || links[link].remove.length > 0) && !kept.includes(link))
      if (unsupported !== undefined) throw new EditRefused(`this tracker keeps no "${unsupported}" link; name the other task in the description or a comment`)
      const fields = [...base]
      if (status !== undefined) fields.push({ field: 'status', to: statusName(status, terms) })
      if (milestone !== undefined) fields.push({ field: 'milestone', to: milestone === null ? null : milestoneName(milestone, terms) })
      const made = componentToMake(newComponent, component == null ? [] : [component], terms, this.deps.poolMachines?.(reader.project) ?? [])
      if (component !== undefined) fields.push({ field: 'component', to: component === null || component.trim() === '' ? null : componentName(component, terms, reader.prefix, made) })
      const fresh = offered.length === 0 ? [] : labelsToMake(offered, labels.add, vocabularyFor(terms), terms.newLabels)
      const add = labels.add.map((each) => labelName(each, terms, fresh))
      if (estimate !== null) estimateOf(editor, terms)
      if (attach.length > 0) filesOf(editor, terms, reader.prefix)
      return { fields, add, fresh, made, terms, files: attach.length === 0 ? [] : await this.uploads(attach, scope) }
    }
    const changes = new Map<string, RunChange>()
    /** The writes of one task; `said` holds what changed, also when a later write throws. */
    const apply = async (tracker: Tracker, project: string, key: string, plan: UpdatePlan, said: string[]): Promise<void> => {
      const editor = editorOf(tracker)
      const notes: string[] = []
      if (plan.files.length > 0) await editor.files!.check?.(key, plan.files)
      if (run !== undefined) {
        // The run is Even Keel's record, not the tracker's: the tracker is asked only that the task exists.
        const current = this.deps.runOf(project, key)
        if (run !== null && (await tracker.tasks([key])).length === 0) throw new EditRefused(`there is no task ${key}`)
        // One a project: a new profile is saved once for all the keys of the call.
        const change = run === null ? null : (changes.get(project) ?? (await RunChange.planned(this.deps, project, run)))
        if (change !== null) changes.set(project, change)
        const { run: next, notes: noted } = (await change?.after(current)) ?? { run: null, notes: [] }
        if (!sameRun(current, next)) {
          this.deps.setRun(project, key, next)
          await editor.noteRun?.(key, current ?? null, next)
          said.push(`run → ${next === null ? 'as the project says' : this.runText(project, next)}`, ...noted, ...this.modelWarning(project, key, next), ...(change?.modelNote(key) ?? []))
        } else said.push(...noted.filter((each) => !each.startsWith('warning: ')))
      }
      if (whole !== undefined && (await editor.describe(key, whole, rev!, notes))) said.push('description replaced', ...notes)
      if ((patches.length > 0 || append !== null) && (await editor.patch(key, patches, append, notes))) said.push('description patched', ...notes)
      for (const field of plan.fields) if (await editor.set(key, field)) said.push(fieldLine(field))
      if (estimate !== null && (await estimateOf(editor, plan.terms)(key, estimate))) said.push(`estimate → ${estimate} min`)
      if (plan.add.length > 0 || labels.remove.length > 0) {
        const before = (await tracker.tasks([key]))[0]?.labels ?? []
        const after = await editor.relabel(key, { add: plan.add, remove: labels.remove })
        const lower = (list: string[]) => new Set(list.map((each) => each.toLocaleLowerCase()))
        const [was, is] = [lower(before), lower(after)]
        const delta = [...after.filter((each) => !was.has(each.toLocaleLowerCase())).map((each) => `+${each}`), ...before.filter((each) => !is.has(each.toLocaleLowerCase())).map((each) => `−${each}`)]
        if (delta.length > 0) said.push(`labels ${delta.join(' ')}`)
      }
      for (const link of LINKS) {
        for (const other of links[link].remove) await editor.link(key, other.trim().toUpperCase(), link, false)
      }
      for (const link of LINKS) {
        for (const other of links[link].add) await editor.link(key, other.trim().toUpperCase(), link, true)
      }
      for (const link of LINKS) {
        const { add: on, remove: off } = links[link]
        const delta = [...on.map((each) => `+${each.trim().toUpperCase()}`), ...off.map((each) => `−${each.trim().toUpperCase()}`)]
        if (delta.length > 0) said.push(`${LINK_WORDS[link]} ${delta.join(' ')}`)
      }
      if (plan.files.length > 0) {
        const notes: string[] = []
        await editor.files!.attach(key, plan.files, notes)
        said.push(`attached ${plan.files.map((file) => file.name).join(', ')}`, ...notes)
      }
    }
    const list = [...groups.values()]
    const plans = new Map<string, UpdatePlan>()
    const changed = new Set<string>()
    let writing = false
    // Set once the tracker broke the call off: the work left behind the answer must not go on to the next task.
    let stopped = false
    try {
      // Several trackers: every one checks the names before the first of them is written to.
      if (list.length > 1) {
        for (const { reader } of list) {
          const checked = this.deps.run(reader.id, (tracker) => prepare(tracker, reader), 'update')
          plans.set(reader.id, await checked.catch((error: unknown) => {
            throw new EditRefused(`${reader.prefix}: ${refusalText(error)}`)
          }))
        }
      }
      for (const { reader, at } of list) {
        await this.deps.run(reader.id, async (tracker) => {
          const plan = plans.get(reader.id) ?? (await prepare(tracker, reader))
          writing = true
          await makeLabels(editorOf(tracker), reader.id, plan.fresh)
          await makeComponent(editorOf(tracker), reader.id, plan.made)
          for (const index of at) {
            if (stopped) return
            const key = keys[index]!
            const said: string[] = []
            try {
              if (plan.made !== null && index === at[0]) said.push(componentMadeIn(plan.made))
              await apply(tracker, reader.project, key, plan, said)
              lines[index] = `${key}: ${said.length === 0 ? 'already so' : said.join('; ')}`
            } catch (error) {
              const done = said.length === 0 ? '' : `${key}: ${said.join('; ')}; then `
              if (!several) throw new EditRefused(`${done}${refusalText(error)}`)
              if (didNotAnswer(error)) throw error
              lines[index] = `${done === '' ? `${key}: ` : done}${refusalText(error)}`
            } finally {
              if (said.length > 0) changed.add(reader.project)
            }
          }
        }, 'update')
      }
    } catch (error) {
      stopped = true
      if (!several || !writing) throw error
      const left = keys.filter((_, index) => lines[index] === undefined)
      const done = lines.filter((line) => line !== undefined)
      throw new EditRefused(
        [...done, `${done.length === 0 ? 'The' : 'Then the'} call broke off: ${refusalText(error)}. Not done: ${left.join(', ')}. Repeat the call: a task already changed answers "already so"`].join('\n'),
      )
    } finally {
      for (const project of changed) await this.refreshed(project)
    }
    return lines.join('\n')
  }

  private async comment(args: Args, scope: TasksScope): Promise<string> {
    const body = args.required('text')
    const { key, reader } = await this.taskOf(args.required('key').trim().toUpperCase(), scope)
    const model = this.modelOf(scope)
    const attach = args.texts('attach')
    const notes: string[] = []
    const attached = await this.deps.run(reader.id, async (tracker) => {
      const editor = editorOf(tracker)
      if (attach.length === 0) {
        await editor.comment(key, body, model, notes)
        return []
      }
      const files = filesOf(editor, await this.termsOf(tracker, reader.id), reader.prefix)
      const uploads = await this.uploads(attach, scope)
      await files.comment(key, body, uploads, model, notes)
      return uploads.map((file) => file.name)
    }, 'comment')
    await this.refreshed(reader.project)
    return [`${key}: comment added${attached.length === 0 ? '' : ` with ${attached.join(', ')}`}`, ...notes].join('; ')
  }

  /** `<Provider> | <model>` of the session that made the call; `null` — not known. */
  private modelOf(scope: TasksScope): string | null {
    return scope.task === null || scope.project === null ? null : this.deps.modelOf(scope.project, scope.task)
  }

  /** The runs of a batch's tasks, checked before the first task is created. */
  private async plannedRuns(project: string, planned: readonly PlannedTask[]): Promise<(RunChange | null)[]> {
    const runs: (RunChange | null)[] = []
    for (const [index, each] of planned.entries()) {
      try {
        const change = each.run === null ? null : await RunChange.planned(this.deps, project, each.run)
        await change?.checkNew()
        runs.push(change)
      } catch (error) {
        throw new EditRefused(`task ${index + 1}: ${refusalText(error)}`)
      }
    }
    return runs
  }

  /** The names a run's line shows: the machines' by the hub, the profiles' by the settings. */
  private runNames(project: string): RunNames {
    const machines = this.deps.machineNames?.() ?? {}
    const { profiles } = this.deps.runSettings(project)
    return { machine: (id) => machines[id] ?? id, profile: (id) => profileOf(profiles, id)?.name ?? id }
  }

  private runText(project: string, run: TaskRun): string {
    return runLine(run, this.runNames(project))
  }

  /** The warning, as the answer's one note, when the run's model is not the project's account's; none — nothing known. */
  private modelWarning(project: string, key: string, run: TaskRun | null): string[] {
    if (run === null) return []
    const own = runProfile(run, this.deps.runSettings(project).profiles)
    if (own === undefined || own.provider === null || own.model === null) return []
    const nearest = this.deps.missingModel?.(project, key, run) ?? null
    return nearest === null ? [] : [missingModelLine(key, own, nearest, run.profile !== null)]
  }

  /** The files `paths` names, read from the session's working folder. */
  private async uploads(paths: string[], scope: TasksScope) {
    if (scope.files === undefined) throw new EditRefused("this session's working folder is not known: nothing can be attached; name the file in the text instead")
    return scope.files.read(paths, this.deps.attachmentLimit())
  }

  /** `project` — the reader's, whose machines name a component's choice. */
  private async termsOf(tracker: Tracker, reader: string, project?: string): Promise<TrackerTerms> {
    const pool = project === undefined ? [] : (this.deps.poolMachines?.(project) ?? [])
    return termsOf(tracker, reader, this.deps.rulesOf(reader), this.deps.sessionLabels?.(reader) === true, this.deps.sessionComponents?.(reader) === true, pool)
  }

  /** The project's read after a write, waited at most `REFRESH_WAIT_MS`: a longer one goes on behind the answer. */
  private async refreshed(project: string): Promise<void> {
    const read = outsideWriting(() => this.deps.refresh(project))
    read.catch(() => undefined)
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, this.deps.refreshWaitMs ?? REFRESH_WAIT_MS)))
    try {
      await Promise.race([read, waited])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The trackers of the call's project: a chain session's address's; otherwise the project whose key — its own or a
   * feed's — `project` gives, by default the address's (the page's chat, BTN-1747); `named` — the tracker that key gives.
   */
  private async projectOf(args: Args, scope: TasksScope): Promise<{ readers: TaskReader[]; named: TaskReader | null }> {
    const chain = scope.project !== null && scope.task !== null
    const key = chain ? undefined : args.text('project')?.trim().toUpperCase() || undefined
    if (scope.project !== null && key === undefined) return { readers: this.deps.readers(scope.project), named: null }
    if (key === undefined) throw new EditRefused('"project" is required: the key of the project, as in its task keys')
    const named = await this.anyReader(key, scope)
    return { readers: this.deps.readers(named.project), named }
  }

  /**
   * The tracker of a task by its key's prefix: a chain session's only among its project's (BTN-1127); otherwise the
   * address's project's first, then any project's.
   */
  private async readerOfTask(key: string, scope: TasksScope): Promise<TaskReader> {
    const parsed = parseTaskId(key)
    if (parsed === null) throw new EditRefused(`"${key}" is not a task key such as ABC-12`)
    const readers = scope.project === null ? [] : this.deps.readers(scope.project)
    const found = readers.find((each) => each.prefix === parsed.project)
    if (found !== undefined) return found
    if (scope.project !== null && scope.task !== null) {
      throw new EditRefused(`${key} is not a task of this project; its trackers give ${readers.map((each) => each.prefix).join(', ')} keys`)
    }
    return this.anyReader(parsed.project, scope)
  }

  /**
   * The task `key` names and its tracker. A key no tracker of the call gives may be a former name of a task whose project
   * came back to the built-in tracker (BTN-1294): the task goes by its key now.
   */
  private async taskOf(key: string, scope: TasksScope): Promise<{ key: string; reader: TaskReader }> {
    try {
      return { key, reader: await this.readerOfTask(key, scope) }
    } catch (error) {
      const now = error instanceof EditRefused ? ((await this.deps.nowOf?.(key)) ?? null) : null
      if (now === null) throw error
      return { key: now, reader: await this.readerOfTask(now, scope) }
    }
  }

  /** The tracker of any project the tools serve whose keys carry this prefix, within a machine's pool. */
  private async anyReader(prefix: string, scope: TasksScope): Promise<TaskReader> {
    const found = this.deps.readerOfPrefix(prefix)
    if (found === null) throw new EditRefused(`no project ${prefix} keeps its tasks where these tools reach`)
    await this.checkPool(found, scope)
    return found
  }

  /** A machine's call without the project in its address reaches only the projects of the machine's pool. */
  private async checkPool(reader: TaskReader, scope: TasksScope): Promise<void> {
    if (scope.machine === undefined || this.deps.inPool === undefined) return
    if (await this.deps.inPool(scope.machine, reader.project)) return
    throw new EditRefused(
      `the project of ${reader.prefix} keys is not on this machine: its tasks are reached from the hub or a machine of the project; a person adds this machine in the project's machines ("Connect a machine")`,
    )
  }
}

/** The tracker `tracker` names among the project's; `null` — none named. */
function trackerArg(args: Args, readers: TaskReader[]): TaskReader | null {
  const prefix = args.text('tracker')?.trim().toUpperCase()
  if (prefix === undefined || prefix === '') return null
  const found = readers.find((each) => each.prefix === prefix)
  if (found === undefined) throw new EditRefused(`the project has no tracker ${prefix}; its trackers are ${readers.map((each) => each.prefix).join(', ')}`)
  return found
}

/** A `task_update` checked against one tracker's names (BTN-957): the same for every key of that tracker. */
interface UpdatePlan {
  fields: TaskField[]
  /** The labels to add, in the tracker's spelling. */
  add: string[]
  /** The labels to make before the first write. */
  fresh: NewLabel[]
  /** The component to make or describe before the first write. */
  made: ComponentPlan | null
  terms: TrackerTerms
  files: TaskUpload[]
}

/** The tasks of a `task_update`: `key`, or `keys` for the same change to several; upper case, each once. */
function keysArg(args: Args): string[] {
  if (args.has('key') && args.has('keys')) throw new EditRefused('pass either "key" or "keys", not both')
  const keys = args.has('keys') ? args.texts('keys') : [args.required('key')]
  const unique = [...new Set(keys.map((each) => each.trim().toUpperCase()).filter((each) => each !== ''))]
  if (unique.length === 0) throw new EditRefused('"key" is required')
  return unique
}

function editorOf(tracker: Tracker): TaskEditor {
  if (tracker.editor === undefined) throw new EditRefused("these tools do not serve this project's tracker; use the tracker's own MCP server")
  return tracker.editor
}

function fieldLine(field: TaskField): string {
  return `${field.field} → ${field.to ?? 'none'}`
}

function createdSoFar(lines: string[]): string {
  return lines.length === 0 ? 'Nothing was created: ' : `Created ${lines.join(', ')}; then `
}

/** A task `tasks_create` made or its retry found made; `text` — its title and the notes on it. */
interface CreatedTask {
  id: string
  text: string
}

/** `mark` goes right after the status. */
function taskLine(task: TrackerTask, mark = ''): string {
  return [task.id, `${task.status.name}${mark}`, ...(task.milestone === null ? [] : [task.milestone.label]), task.title].join(' · ')
}
