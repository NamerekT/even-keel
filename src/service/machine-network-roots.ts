import type { MachineRecord } from '../link/hub-store.js'
import { isRootsView, type RootsView } from '../link/roots.js'
import type { MachineAbout, MachineRoot } from '../link/view.js'
import { fail } from '../notice/notice.js'
import { servicesOf } from './machine-network-accounts.js'
import type { NetworkHost } from './machine-network-options.js'
import { rootsInside, sameFolder } from './machine-roots.js'

/** What the machine told after a change of its folders (`ROOTS_EVENT`): its report has it without the next handshake. */
export async function rootsTold(host: NetworkHost, machine: string, told: unknown): Promise<void> {
  if (!isRootsView(told)) {
    host.options.log(`machines: machine ${machine} told its folders of projects in an unknown form: left as they were`)
    return
  }
  const before = (await host.options.store.machine(machine))?.about?.root
  await keep(host, machine, told)
  host.options.log(`machines: machine ${machine} has ${told.roots.length} folder(s) of projects: ${told.roots.map((root) => root.folder).join(', ')}`)
  // A project with no folder of its own lies inside the main one.
  if (before !== told.root) void host.brief(machine)
  host.options.changed()
}

/**
 * The folder the machine's new projects are cloned into by default. A project connected without a folder of its own
 * lies inside the main one by name: its folder is written down first, so that the change moves no project.
 */
export async function setMainFolder(host: NetworkHost, machine: string, folder: string): Promise<void> {
  const { record, about, root } = await listed(host, machine, folder)
  if (root.missing === true) throw fail('machines.folderMissing', { folder: root.folder })
  const services = await servicesOf(host, machine)
  const { rows } = await host.options.db.query<{ project_id: string }>('select project_id from project_machines where machine_id = $1 and folder is null', [record.id])
  for (const { project_id: project } of rows) {
    const kept = host.folderOf(project, null, about.root)
    if (kept !== undefined) await host.options.db.query('update project_machines set folder = $3 where project_id = $1 and machine_id = $2 and folder is null', [project, record.id, kept])
  }
  await keep(host, record.id, await services.roots.setMain(root.folder))
  host.options.log(`machines: the main folder of projects of machine ${record.id} (${record.name}) is ${root.folder}`)
  await host.brief(record.id)
  host.options.changed()
}

/** Takes a folder off the machine's list; its disk is not touched. One that holds a connected project stays, turned off there or not. */
export async function removeFolder(host: NetworkHost, machine: string, folder: string): Promise<void> {
  const { record, about, root } = await listed(host, machine, folder)
  const { rows } = await host.options.db.query<{ project_id: string; folder: string | null }>('select project_id, folder from project_machines where machine_id = $1 order by project_id', [record.id])
  const projects = rows.flatMap((row) => {
    const at = host.folderOf(row.project_id, row.folder, about.root)
    return at === undefined ? [] : [{ project: row.project_id, folder: at }]
  })
  const view = rootsInside(about, projects).find((each) => each.folder === root.folder)!
  if (view.main === true) throw fail('machines.folderMain', { folder: root.folder })
  if (view.holds.length > 0) throw fail('machines.folderHolds', { folder: root.folder, projects: view.holds.join(', ') })
  await keep(host, record.id, await (await servicesOf(host, machine)).roots.remove(root.folder))
  host.options.log(`machines: the folder of projects ${root.folder} is taken off machine ${record.id} (${record.name})`)
  await host.brief(record.id)
  host.options.changed()
}

/** The machine's folder `folder`, asked of a machine on the link that knows the commands. */
async function listed(host: NetworkHost, machine: string, folder: string): Promise<{ record: MachineRecord; about: MachineAbout; root: MachineRoot }> {
  const record = await host.foreign(machine)
  const { about } = record
  if (!host.hub.connected(record.id)) throw fail('pool.offline', { name: record.name })
  if (about?.roots === undefined) throw fail('machines.foldersOld', { name: record.name })
  const root = about.roots.find((each) => sameFolder(each.folder, folder))
  if (root === undefined) throw fail('machines.folderUnknown', { folder })
  return { record, about, root }
}

async function keep(host: NetworkHost, machine: string, view: RootsView): Promise<void> {
  const about = (await host.options.store.machine(machine))?.about ?? null
  if (about !== null) await host.options.store.described(machine, { ...about, root: view.root, roots: view.roots })
}
