import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { keepHandoffNote, keepMessageNote, lastHandoffNote, messageNote, noteFrom, writeHandoffNote, type HandoffNote } from '../chain/handoff-notes.js'
import { readNotedSnapshots, saveSnapshot, type HandoffSnapshot } from '../chain/snapshots.js'
import { forgetProjectRows } from '../chain/store.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { openDatabase, STEPS } from './database.js'

const CURRENT = '00000000-0000-4000-8000-0000000000a1'
const OLDER = '00000000-0000-4000-8000-0000000000a0'
const MACHINE = '88888888-8888-4888-8888-888888888888'

const note = (sessionId: string, text: string, task = 'ABC-2'): HandoffNote => ({
  project: ABC,
  task,
  sessionId,
  branch: 'abc-2/parser',
  machine: MACHINE,
  at: '2026-10-01T11:00:00.000Z',
  note: text,
})

describe('step 53: the handoff notes (BTN-1046)', { timeout: 120_000 }, () => {
  it('makes the table of the frozen sample and reads its rows', async () => {
    const frozen = await PGlite.create()
    const made = await openDatabase(undefined, STEPS.slice(0, 51))
    try {
      await frozen.exec(fixture(53))
      expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
      await readsWhole(frozen, 53, 53)
      expect(await lastHandoffNote(frozen, ABC, 'ABC-2')).toMatchObject({ sessionId: CURRENT, branch: 'abc-2/parser', machine: MACHINE, note: expect.stringContaining('Done: the parser.') })
      await insertRows(made, await rowsOf(frozen))
      expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    } finally {
      await Promise.all([frozen.close(), made.close()])
    }
  })

  it('takes the sample of the step before', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(52))
      await db.exec(STEPS[50]!)
      expect(await lastHandoffNote(db, ABC, 'ABC-2')).toBeUndefined()
    } finally {
      await db.close()
    }
  })
})

describe('handoff notes', { timeout: 120_000 }, () => {
  it("keeps a note only from the session the launch journal names last for the task", async () => {
    const frozen = await PGlite.create()
    const db = await openDatabase(undefined)
    try {
      await frozen.exec(fixture(53))
      // Brought up to the current steps first: the copy writes a column a v53 row lacks as null, and a later not-null one refuses it.
      for (const step of STEPS.slice(51)) await frozen.exec(step)
      await insertRows(db, await rowsOf(frozen))
      expect(await writeHandoffNote(db, note(OLDER, 'late note of the session before'))).toBe('stale')
      expect(await writeHandoffNote(db, note(CURRENT, 'ABC-3 is the next step', 'ABC-3'))).toBe('notLaunched')
      expect(await writeHandoffNote(db, note(CURRENT, 'Done: the lexer. Next: the parser.'))).toBeNull()
      expect((await lastHandoffNote(db, ABC, 'ABC-2'))?.note).toBe('Done: the lexer. Next: the parser.')
      await keepHandoffNote(db, note(OLDER, 'read from the file of the session handed over'))
      expect((await lastHandoffNote(db, ABC, 'ABC-2'))?.sessionId).toBe(OLDER)
      await forgetProjectRows(db, ABC)
      expect(await lastHandoffNote(db, ABC, 'ABC-2')).toBeUndefined()
    } finally {
      await Promise.all([frozen.close(), db.close()])
    }
  })

  it('keeps a note given as the last message once, however often the machine reports it (BTN-2124)', async () => {
    const frozen = await PGlite.create()
    const db = await openDatabase(undefined)
    try {
      await frozen.exec(fixture(53))
      for (const step of STEPS.slice(51)) await frozen.exec(step)
      await insertRows(db, await rowsOf(frozen))
      const count = async () => (await db.query<{ n: number }>('select count(*)::int as n from handoff_notes')).rows[0]!.n
      const before = await count()
      const session = { sessionId: CURRENT, branch: 'abc-2/parser', note: '# Handoff note\nNext: npm test', checkpoint: '', lastReplyAt: '2026-10-01T12:00:00.000Z' }
      const given = messageNote({ ...session, workdir: '', transcript: null, recent: [], lastMessage: null } as never, ABC, 'ABC-2', MACHINE)!
      expect(given).toMatchObject({ project: ABC, task: 'ABC-2', at: '2026-10-01T12:00:00.000Z', note: '# Handoff note\nNext: npm test' })
      expect(await keepMessageNote(db, given)).toBeNull()
      expect(await keepMessageNote(db, given)).toBeNull()
      expect(await count()).toBe(before + 1)
      expect((await lastHandoffNote(db, ABC, 'ABC-2'))?.note).toBe('# Handoff note\nNext: npm test')
      expect(messageNote({ ...session, checkpoint: null } as never, ABC, 'ABC-2', MACHINE)).toBeUndefined()
      expect(messageNote({ ...session, note: null } as never, ABC, 'ABC-2', MACHINE)).toBeUndefined()
    } finally {
      await Promise.all([frozen.close(), db.close()])
    }
  })

  it("gives Tally a snapshot kept without its note the one its prompt holds (BTN-2549)", async () => {
    const db = await openDatabase(undefined)
    try {
      const snapshot = (sessionId: string, prompt: string): HandoffSnapshot =>
        ({ at: '2026-11-20T10:00:00.000Z', task: 'ABC-2', sessionId, previous: CURRENT, reason: 'checkpoint', prompt, notePath: null, note: null })
      await keepHandoffNote(db, note(CURRENT, '# Handoff note\nNext: npm test\n'))
      await keepHandoffNote(db, note(CURRENT, 'npm test'))
      await saveSnapshot(db, snapshot('s1', 'ABC-2\n\n# Handoff note\nNext: npm test\n\nUnattended.\n'))
      await saveSnapshot(db, snapshot('s2', 'ABC-2\n\nThe limit is out.\n'))
      expect((await readNotedSnapshots(db)).map((each) => each.note)).toEqual(['# Handoff note\nNext: npm test\n', null])
    } finally {
      await db.close()
    }
  })

  it("gives a handoff the note only when the session handed over wrote it", () => {
    const kept = { sessionId: CURRENT, at: '2026-10-01T11:00:00.000Z', note: 'Next: npm test' }
    expect(noteFrom(kept, CURRENT)).toBe('Next: npm test')
    expect(noteFrom(kept, OLDER)).toBeNull()
    expect(noteFrom({ ...kept, note: '  ' }, CURRENT)).toBeNull()
    expect(noteFrom(undefined, CURRENT)).toBeNull()
  })
})
