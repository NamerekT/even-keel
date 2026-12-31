import type { Db } from '../storage/database.js'

/**
 * The sites a project keeps signed in when a person signs out of all (BTN-2704, `docs/browser/sign-ins.md`): one mark
 * for every machine's browser and the desktop app's.
 */
export async function keptSites(db: Db, project: string): Promise<string[]> {
  const { rows } = await db.query<{ site: string }>('select site from browser_kept_sites where project_id = $1 order by site', [project])
  return rows.map((row) => row.site)
}

export async function keepSite(db: Db, project: string, site: string, keep: boolean): Promise<void> {
  await db.query(
    keep
      ? 'insert into browser_kept_sites (project_id, site) values ($1, $2) on conflict (project_id, site) do nothing'
      : 'delete from browser_kept_sites where project_id = $1 and site = $2',
    [project, site],
  )
}
