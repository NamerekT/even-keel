import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import type { TestProject } from 'vitest/node'
import { migrateDatabase, openDatabase, STEPS } from '../src/storage/database.js'
import { PostgresDatabase } from '../src/storage/postgres.js'
import { copyTemplate, templateFiles, type TemplateFiles } from './copy-template.js'
import { dropTestDatabases, newTestDatabase, TEST_POSTGRES } from './postgres-server.js'

export interface DatabaseTemplate extends TemplateFiles {
  dump: string
}

declare module 'vitest' {
  export interface ProvidedContext {
    pgliteTemplate: DatabaseTemplate
    databaseTemplates: { sqlite: DatabaseTemplate; current: DatabaseTemplate }
    /** The database of the current schema on the server of `EVEN_KEEL_TEST_POSTGRES`, copied for each test. */
    postgresTemplate: string | null
  }
}

/** Real schema steps run here, outside the test workers and their template mocks. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const root = mkdtempSync(join(tmpdir(), 'even-keel-pglite-'))
  if (TEST_POSTGRES !== undefined) process.env.EVEN_KEEL_TEST_RUN = randomBytes(4).toString('hex')
  const cleanup = async () => {
    rmSync(root, { recursive: true, force: true })
    if (TEST_POSTGRES !== undefined) await dropTestDatabases()
  }
  const save = async (name: string, db: PGlite): Promise<DatabaseTemplate> => {
    const dump = join(root, `${name}.tar`)
    try {
      writeFileSync(dump, Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer()))
    } finally {
      await db.close()
    }
    return { ...templateFiles(join(root, name)), dump }
  }
  try {
    const fresh = await save('fresh', await PGlite.create({ dataDir: join(root, 'fresh') }))
    await copyTemplate(fresh, join(root, 'sqlite'))
    const sqlite = await save('sqlite', await openDatabase(join(root, 'sqlite'), STEPS.slice(0, 1)))
    await copyTemplate(fresh, join(root, 'current'))
    const current = await save('current', await openDatabase(join(root, 'current')))
    project.provide('pgliteTemplate', fresh)
    project.provide('databaseTemplates', { sqlite, current })
    project.provide('postgresTemplate', TEST_POSTGRES === undefined ? null : await postgresTemplate())
    return cleanup
  } catch (error) {
    await cleanup()
    throw error
  }
}

async function postgresTemplate(): Promise<string> {
  const { settings } = await newTestDatabase()
  const db = await PostgresDatabase.open(settings, { log: console.error, fenced: () => {} })
  await migrateDatabase(db, db.server)
  await db.close()
  return settings.database
}
