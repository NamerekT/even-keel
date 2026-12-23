import { describe, expect, it } from 'vitest'
import { taskNoteOf } from './task-note.js'

const NOTES = { git: '.temp/handoff.md', own: '.temp/handoff-ABC-1.md', server: 'handoff_write' }

describe('the handoff note of a task by its project', () => {
  const asked: [string, string][] = []
  const noteOf = (project: string | undefined) =>
    taskNoteOf(
      { settings: { repository: { git: true }, folder: { git: false }, served: { git: true }, 'served-folder': { git: false } } } as never,
      { bringsServer: (each, server) => (asked.push([each, server]), each.startsWith('served')) },
      project,
      'ABC-1',
    )

  it.each<[string, string | undefined, string]>([
    ['a repository without the tasks server: the note of its worktree', 'repository', NOTES.git],
    ['a folder without git and without the tasks server: a note of its own, the folder is every task’s', 'folder', NOTES.own],
    ['a repository with the tasks server: the server', 'served', NOTES.server],
    ['a folder without git, with the tasks server: the server', 'served-folder', NOTES.server],
    ['a task of no project: the note of a worktree, no packages asked', undefined, NOTES.git],
  ])('%s', (_name, project, note) => {
    asked.length = 0
    expect(noteOf(project)).toBe(note)
    expect(asked).toEqual(project === undefined ? [] : [[project, 'tasks']])
  })
})
