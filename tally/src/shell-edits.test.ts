import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { noDiff, oneFile, severalFiles } from '../../test/fixtures/bash-edit-diff.js'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { rowsOf } from './machine-rows.js'
import { BatchBuilder, emptyBatch, type ParseContext } from './parse.js'

const cwd = '/home/john/projects/demo'
const row = { sessionId: 's1', cwd, timestamp: '2026-12-27T10:00:00.000Z' }

const call = (id: string, command: string, name = 'Bash') => JSON.stringify({
  ...row, type: 'assistant', uuid: `${id}-a`,
  message: { id: `${id}-m`, role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command } }] },
})

const result = (id: string, toolUseResult: unknown) => JSON.stringify({
  ...row, type: 'user', uuid: `${id}-u`,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '' }] },
  toolUseResult,
})

const parse = (rows: string[], context: Partial<ParseContext> = {}) => {
  const builder = new BatchBuilder({ account: 'global', launches: new Map(), ...context })
  for (const text of rows) builder.push(text)
  return builder.batch
}

const changed = (rows: string[], context?: Partial<ParseContext>) =>
  Object.fromEntries([...parse(rows, context).shellEdits.values()].map((edit) => [edit.toolUseId, edit.files]))

it('takes the files of a shell call from its command, named as a file call names one', () => {
  expect(changed([
    call('t1', "sed -i 's/a/b/' src/a.ts"),
    call('t2', 'cat src/a.ts'),
    call('t3', 'echo x > .temp/dump.txt'),
    call('t4', "sed -i 's/a/b/' src/a.ts", 'Read'),
  ])).toEqual({ t1: ['src/a.ts'] })
})

it('takes the files the CLI lists in the result over the ones the command names', () => {
  expect(changed([call('t1', 'node fix.mjs'), result('t1', severalFiles)])).toEqual({ t1: ['src/a.ts', 'old.html'] })
  expect(changed([call('t2', "sed -i 's/a/b/' src/b.ts"), result('t2', oneFile)])).toEqual({ t2: ['src/a.ts'] })
  expect(changed([call('t3', "sed -i 's/a/b/' src/b.ts"), result('t3', noDiff)])).toEqual({ t3: ['src/b.ts'] })
})

it('takes them in the backfill of transcripts read before, and nothing else of those rows', () => {
  const batch = parse([call('t1', "sed -i 's/a/b/' src/a.ts"), result('t1', oneFile)], { serviceOnly: true })
  expect([...batch.shellEdits.values()]).toEqual([{ toolUseId: 't1', files: ['src/a.ts'] }])
  expect(batch.calls.size).toBe(0)
})

it('stores them on the tool call, a machine\'s rows and the backfill\'s alike', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-shell-edits-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    await db.writeMachine('machine-1', rowsOf(parse([call('t1', "sed -i 's/a/b/' src/a.ts")])))
    // The result in a later chunk replaces what the command named.
    await db.writeMachine('machine-1', rowsOf(parse([result('t1', severalFiles)])))
    // The backfill may bring the files of a call whose row is not stored yet.
    const early = emptyBatch()
    early.shellEdits.set('t2', { toolUseId: 't2', files: ['src/b.ts'] })
    await db.writeServiceRows(early)
    // A rule file's edit is stored unsized before its result, and takes the size when it comes.
    const rules = { rules: { home: '/home/other', skills: new Map() } }
    const edit = call('t3', "sed -i 's/a/b/' CLAUDE.md")
    const diff = { bashEditDiff: { files: [{ filePath: `${cwd}/CLAUDE.md`, hunks: [{ lines: ['-a', '+b', '+c'] }] }] } }
    await db.writeRules(parse([edit], rules))
    await db.writeRules(parse([edit, result('t3', diff)], rules))

    await client.connect()
    const { rows } = await client.query('select tool_use_id as id, changed_files as files from tool_calls order by 1')
    expect(rows).toEqual([{ id: 't1', files: ['src/a.ts', 'old.html'] }, { id: 't2', files: ['src/b.ts'] }])
    const sizes = await client.query('select added, removed from rule_edits')
    expect(sizes.rows).toEqual([{ added: 2, removed: 1 }])
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
