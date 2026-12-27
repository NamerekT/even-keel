import { askUserSpec } from './asks.js'

/** A tool as `tools/list` gives it. */
export interface ToolSpec {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

const text = { type: 'string' }
const texts = { type: 'array', items: text }
const ref = { ...texts, description: 'task keys, or #N for the N-th task of this call' }
const change = (what: string) => ({ type: 'object', properties: { add: texts, remove: texts }, additionalProperties: false, description: what })
const project = { type: 'string', description: 'project key; needed only without a project in the server address' }
const projectByDefault = { type: 'string', description: "another project by its key; none — this server's project" }
const estimate = { type: 'integer', minimum: 1, description: 'minutes of your own active work; only where the chain: line says estimate: yes' }
const field = { type: ['string', 'null'] }
// No `type` list with `array` or `object` (EKR-162): Gemini through the Copilot API refuses the whole request over one.
// The handler still takes `null` for both; the schema names `[]` and every field `null` instead.
const run = {
  type: 'object',
  properties: {
    profile: { ...field, description: 'a launch profile by its name, instead of the fields below' },
    account: { ...field, description: 'an account of the agent, by its name' },
    provider: field,
    model: field,
    effort: field,
    window: { type: ['integer', 'null'], description: 'auto-compaction window, tokens' },
    prompt: { ...field, description: "added to every new session's prompt" },
    saveAs: { ...text, description: 'keep the fields as a new launch profile of this name; without it they are only for this task' },
    machines: { type: 'array', items: { type: 'string' }, description: 'machines of the pool by name or id, or systems: Windows, Linux, macOS; only these take the task; ["any"] — any machine, whatever its component says; [] clears them' },
  },
  additionalProperties: false,
  description:
    "what the task's sessions run on, kept by Even Keel: a launch profile or its fields, an account, the machines; only when the user named one, but a system also when the work can be done or checked on it alone. A model that has a launch profile goes by that profile; a model needs its provider; null clears a field",
}
const runChange = { ...run, description: `${run.description}, every field null — the whole run` }
const tracker = (fallback: string) => ({ type: 'string', description: `one tracker of the project by its key prefix (GH of GH-12); none — ${fallback}` })

const attach = { ...texts, description: 'files of your working folder to attach, only when text is not enough: paths relative to it or absolute' }

/** The fields only some trackers keep (BTN-895): a session's tools have one only where a tracker of its project keeps it. */
export interface ToolFields {
  components: boolean
  attachments: boolean
  /** A session may make a label (BTN-2279): the project's "Sessions may create labels" is on. */
  newLabels: boolean
  /** A session may make a component (BTN-2514): the project's "Sessions may create components" is on. */
  newComponents: boolean
  /** `tasks_create` asks for every task's component (BTN-2615): "Sessions must choose a component" and a tracker that names one. */
  componentRequired?: boolean
}

const newLabels = {
  type: 'array',
  items: { type: 'object', properties: { name: text, meaning: { ...text, description: 'one short phrase: when to put it' } }, required: ['name', 'meaning'], additionalProperties: false },
  description: 'labels to make because none of the existing ones fits by its meaning; name each in labels too',
}

const newComponent = {
  type: 'object',
  properties: {
    name: text,
    description: { ...text, description: 'one line: what belongs here' },
    machines: { ...texts, description: 'where its tasks run: machines by name or systems (Windows, Linux, macOS); left out — anywhere' },
  },
  required: ['name', 'description'],
  additionalProperties: false,
  description: 'a component to make, for a part of the project more tasks will come to; name it in "component" too. An existing one without a description gets it',
}

/** The tool a chain session writes its handoff note with (BTN-1046): the hub keeps it for the next session. */
export const HANDOFF_TOOL = 'handoff_write'

/**
 * The five tools (BTN-768): short enough that an agent loads them at once, with no deferred schemas. Names, never ids;
 * no tool deletes anything. A chain session's address names its task (`withTask`): it gets `handoff_write` too, and no
 * `project`; an address with a project and no task (the page's chat, BTN-1747) takes `project` as an option. `asks` —
 * the address says its agent has no question tool of its own: it gets `ask_user` (BTN-2138).
 */
export function toolSpecs(withProject: boolean, fields: ToolFields = { components: true, attachments: true, newLabels: true, newComponents: true }, withTask = true, asks = false): ToolSpec[] {
  const scoped = (properties: Record<string, unknown>) => (!withProject ? { project, ...properties } : withTask ? properties : { project: projectByDefault, ...properties })
  const extra = (component: unknown) => ({
    ...(fields.components ? { component } : {}),
    ...(fields.attachments ? { attach } : {}),
  })
  const component = { ...text, description: 'a component of the tracker, where its chain: line names components' }
  // A field the model sees before the call: a reminder after it went unheeded (BTN-2615).
  const must = fields.components && fields.componentRequired === true
  const newTaskComponent = must ? { type: ['string', 'null'], description: `${component.description}; null — none fits` } : component
  return [
    {
      name: 'tasks_list',
      description: 'Tasks of the project, one line each: key, status, milestone, title. Open tasks unless status says otherwise; every tracker of the project at once.',
      inputSchema: {
        type: 'object',
        properties: scoped({
          tracker: tracker('all of them'),
          status: { ...texts, description: 'status names; ["all"] for every status' },
          milestone: text,
          label: text,
          parent: { ...text, description: 'subtasks of this task' },
          text: { ...text, description: 'a word of the title' },
        }),
        ...(!withProject ? { required: ['project'] } : {}),
        additionalProperties: false,
      },
    },
    {
      name: 'task_read',
      description: 'A task as Markdown: a short head with the description revision, then the description, the attachments as file paths to open with Read; comments and the change history on request.',
      inputSchema: {
        type: 'object',
        properties: { key: text, comments: { type: 'boolean' }, history: { type: 'boolean', description: "who changed which field and when; only Even Keel's own tracker keeps it" } },
        required: ['key'],
        additionalProperties: false,
      },
    },
    {
      name: 'tasks_create',
      description:
        "Creates tasks with every field at once and answers with each one's status; without status it is the tracker's default, which may be in the chain already. Links inside the call go by #N and stay within one tracker. Unknown labels and milestones are refused. Pass retry: a repeat with the same retry returns the tasks already created.",
      inputSchema: {
        type: 'object',
        properties: scoped({
          tracker: tracker("the session task's"),
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: text,
                description: text,
                status: text,
                priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low', 'none'] },
                milestone: text,
                labels: texts,
                estimate,
                run,
                parent: { ...text, description: 'a key, or #N of an earlier task of this call' },
                blocks: ref,
                blockedBy: ref,
                relates: ref,
                ...extra(newTaskComponent),
              },
              required: must ? ['title', 'component'] : ['title'],
              additionalProperties: false,
            },
          },
          ...(fields.newLabels ? { newLabels } : {}),
          ...(fields.newComponents ? { newComponent } : {}),
          retry: { ...text, description: 'any unique string of this call' },
        }),
        required: withProject ? ['tasks'] : ['project', 'tasks'],
        additionalProperties: false,
      },
    },
    {
      name: 'task_update',
      description:
        'Changes any fields at once; keys instead of key makes the same change to several tasks in one call, a line a task. Description: patches replace [{old, new}] (old found exactly once) and append need no revision; a whole description needs rev from task_read.',
      inputSchema: {
        type: 'object',
        properties: {
          key: text,
          keys: { ...texts, description: 'several tasks instead of key: the same fields, labels and links for each; no title or description edits' },
          title: text,
          status: text,
          priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low', 'none'] },
          milestone: { type: ['string', 'null'] },
          parent: { type: ['string', 'null'] },
          estimate,
          run: runChange,
          labels: change('label names'),
          ...(fields.newLabels ? { newLabels } : {}),
          ...(fields.newComponents ? { newComponent } : {}),
          blocks: change('tasks this one blocks'),
          blockedBy: change('tasks that block this one'),
          relates: change('related tasks'),
          replace: {
            type: 'array',
            items: { type: 'object', properties: { old: text, new: text }, required: ['old', 'new'], additionalProperties: false },
          },
          append: { ...text, description: 'a section added at the end' },
          description: { ...text, description: 'the whole new description; needs rev' },
          rev: { type: 'integer' },
          ...extra({ ...component, type: ['string', 'null'] }),
        },
        additionalProperties: false,
      },
    },
    {
      name: 'task_comment',
      description: 'Adds a Markdown comment to a task.',
      inputSchema: {
        type: 'object',
        properties: { key: text, text, ...(fields.attachments ? { attach } : {}) },
        required: ['key', 'text'],
        additionalProperties: false,
      },
    },
    ...(withTask ? [handoffSpec] : []),
    ...(asks ? [askUserSpec] : []),
  ]
}

const handoffSpec: ToolSpec = {
  name: HANDOFF_TOOL,
  description:
    "Keeps your task's handoff note with Even Keel; a fresh session gets its text in its prompt. Write it when asked for a checkpoint, then end your turn with a last line CHECKPOINT: alone. A later call replaces the note.",
  inputSchema: {
    type: 'object',
    properties: {
      text: { ...text, description: 'what is done, what is left, the current hypotheses, what was tried and ruled out, the files and symbols that matter, the exact next command' },
    },
    required: ['text'],
    additionalProperties: false,
  },
}
