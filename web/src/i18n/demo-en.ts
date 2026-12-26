import type { Messages } from './ru.js'

export const demoEn: Messages['demo'] = {
  watch: 'Look at the demo',
  watchDesc: 'About two minutes. The agent is a script: no account, no money.',
  connect: 'Connect your own',
  banner: 'This is the demo: the agent is a script, nothing is spent',
  remove: 'Remove',
  removeTitle: 'Remove the demo',
  removeQuestion: 'The demo is still running. Its session stops, and the project, its tasks and its folder are deleted.',
  removeCancel: 'Keep it',
  endTitle: 'The demo is over',
  endText: 'The chain went through every task: a session did each, its branch merged into the main one, the task closed. Your own project runs the same way, only with a real agent.',
  endTextPlain: "The chain went through every task: a session did each in the project's folder, its answer went into the task as a comment, the task closed. Your own project runs the same way, only with a real agent.",
  again: 'Run again',
  more: 'More demo actions',
  wizardRemove: 'Remove the demo',
  wizardRemoveHint: "The demo's project, its tasks and its folder are deleted once your project is added.",
}
