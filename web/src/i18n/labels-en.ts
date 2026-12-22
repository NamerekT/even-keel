import type { Messages } from './ru.js'

const tasks = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`

export const labelsEn: Messages['labels'] = {
  tab: 'Labels',
  title: 'Labels',
  hint: 'Every label has a meaning: a short phrase that says when to put it. Sessions read the meanings as they start and pick a label for a new task by them. A task that none fits stays without a label.',
  add: '+ New label',
  sessions: 'Sessions may create labels',
  sessionsHint: 'A session that finds no fitting label creates one together with its meaning: it is marked “new” here until you save it. Off — a session takes only the labels of this list.',
  name: 'Label',
  meaning: 'Meaning',
  open: 'Open',
  total: 'Total',
  fresh: 'new',
  freshTip: 'A session created this label. Save it to clear this mark.',
  builtin: 'built-in',
  builtinTip: 'Even Keel’s own label: it is neither changed nor deleted.',
  noMeaning: 'no meaning',
  none: '—',
  loading: 'Reading the labels…',
  edit: (name) => `Edit the label ${name}`,
  editTitle: (name) => `Label ${name}`,
  newTitle: 'New label',
  nameField: 'Name',
  meaningField: 'Meaning',
  meaningHint: 'One short phrase that says when to put this label. Every session of the project reads it.',
  meaningPlaceholder: 'When to put this label',
  openCount: 'Open',
  closedCount: 'Closed',
  cancel: 'Cancel',
  save: 'Save',
  create: 'Create',
  createForTask: 'Create and add',
  remove: 'Delete',
  removeTitle: (name) => `Delete the label “${name}”?`,
  removeText: (count) => (count === 0 ? 'No task has this label.' : `The label comes off every task, closed ones too: ${tasks(count)}.`),
  removeExcluded: (open) =>
    open === 0
      ? 'The chain passes over tasks with this label. Once it is gone, the chain takes such tasks too.'
      : `The chain passes over tasks with this label. Once it is gone, the chain can take ${tasks(open)} now left for you.`,
  removeRequired: 'The chain takes only tasks with the required labels, and this is one of them. Once it is gone, tasks that had no other leave the chain.',
  merge: 'Merge…',
  mergeTitle: (name) => `Merge the label “${name}” with another`,
  mergeTo: 'With which label',
  mergePick: 'Pick a label',
  mergeText: (name, to, count) =>
    count === 0 ? `The label “${name}” goes away, “${to}” stays.` : `Every task with the label “${name}” gets “${to}”, closed ones too: ${tasks(count)}. “${name}” itself goes away.`,
  mergeRule: {
    excluded: (to) => `The chain rule “Don't take” moves to “${to}”: the chain will not take tasks with it.`,
    required: (to) => `The chain rule “Required” moves to “${to}”: tasks with it enter the chain.`,
  },
  mergeInto: {
    excluded: (to) => `The chain rules say “Don't take” for “${to}”: the chain will not take the merged tasks.`,
    required: (to) => `The chain rules require “${to}”: the merged tasks enter the chain.`,
  },
  mergeDo: 'Merge',
  meanings: {
    question: 'the task holds a question for you: without an answer the session gets stuck',
    bug: 'something is broken or works not as it should, in finished work or anywhere else',
  },
}
