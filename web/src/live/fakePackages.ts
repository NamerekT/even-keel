import { fail, notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, PackageCell, PackageProblem, PackagesView, PackageView } from '../../../src/state.js'

interface FakePackage extends PackageView {
  /** The variables its servers read. */
  keys: string[]
}

interface Catalog {
  packages: FakePackage[]
  choices: Record<string, Record<string, 'on' | 'off'>>
  own: Record<string, Record<string, Record<string, string | null>>>
  keys: Record<string, boolean>
  imports: Record<string, string[]>
  gateway: boolean
  /** Claude Code knows Even Keel's marketplace. */
  marketplace: boolean
  missingClaude: boolean
  /** The servers have not answered since the service started. */
  probing: boolean
  /** The forgejo server does not answer its probe. */
  silent: boolean
  /** The browser package has no browser yet. */
  browser: boolean
  /** Even Keel's own plugins the catalog lacks are listed as rows that are off. */
  listsOwn: boolean
}

const TASKS_PACKAGE = 'tasks@even-keel'
const BROWSER_PACKAGE = 'browser@even-keel'

/** Even Keel's own plugins with the servers each brings: one the catalog lacks is a row that is off (BTN-2223). */
const OWN: Record<string, string[]> = {
  huly: ['huly'],
  github: ['github'],
  linear: ['linear'],
  gitlab: ['gitlab'],
  jira: ['jira'],
  forgejo: ['forgejo'],
  tasks: ['tasks'],
  logbook: ['logbook'],
  secrets: ['secrets'],
  browser: ['browser'],
  tally: [],
}

const base = { installed: true, latest: null, fetched: null, installing: false, error: null, note: null, removed: false, builtIn: false, unpinned: [] as string[], scripts: null as boolean | null }
const fetched = new Date(Date.now() - 3 * 3_600_000).toISOString()

/**
 * `?packages=`: `blocked` — a key is missing and XYZ waits, `gateway` — the gateway cannot listen, `empty` — no
 * packages, `marketplace` — Claude Code does not know Even Keel's marketplace, `tracker` — DEMO turns the Huly plugin
 * off and lacks the tracker's server, `noTracker` — the Huly plugin is off and not installed, so every project gets the task in
 * its prompt and its packages offer the plugin, `probing` — no server has answered since the service started, `silent` —
 * the forgejo server does not answer, `installing` — the playwright and secrets plugins are being installed, `failed` —
 * the secrets plugin did not install, `browser` — the browser package is on everywhere: DEMO's machine lacks a library of
 * Chromium, the others download it, `browserReady` — it is on everywhere and every machine has its browser, `both` — DEMO has the tasks plugin on beside the Huly plugin; without it everything
 * is ready, `chat` — two dozen servers, for the packages menu of an open chat (BTN-2320). Even Keel's own plugins the catalog lacks are rows that are off, but for `empty`. OPS runs on Codex, so the Huly plugin is MCP only there.
 */
export function fakePackages(projects: string[], mode: string | null): PackagesView {
  const catalog: Catalog = {
    packages: [
      { ...base, name: 'huly@even-keel', kind: 'plugin', version: '0.4.2', latest: '0.4.3', default: true, settings: { TOOLSETS: 'issues,projects,comments' }, servers: ['huly'], scripts: false, extras: true, keys: ['HULY_EMAIL', 'HULY_PASSWORD'] },
      // Another tracker's plugin, off by default: a project's packages fold it under "1 more".
      { ...base, name: 'github@even-keel', kind: 'plugin', version: '0.2.0', default: false, settings: {}, servers: ['github'], extras: true, keys: [] },
      { ...base, name: 'playwright@claude-plugins-official', kind: 'plugin', version: '1.0.0', latest: '1.1.0', fetched, default: false, settings: {}, servers: ['playwright'], extras: false, keys: [] },
      // Built in (BTN-986): every project has it, with no switches.
      { ...base, name: 'agent-bridge@even-keel', kind: 'plugin', version: '1.0.0', default: true, settings: {}, servers: [], extras: true, keys: [], builtIn: true },
      { ...base, name: 'forgejo', kind: 'mcp', version: '2.3.0', default: true, settings: { FORGEJO_URL: 'https://git.example.com', FORGEJO_WEBHOOK_SECRET: null }, servers: ['forgejo'], unpinned: ['forgejo'], extras: false, keys: ['FORGEJO_TOKEN'] },
    ],
    choices: {
      DEMO: { 'playwright@claude-plugins-official': 'on', ...(mode === 'tracker' ? { 'huly@even-keel': 'off' as const } : {}) },
      OPS: { forgejo: 'off' },
      ...(mode === 'trackerAbc' ? { ABC: { 'huly@even-keel': 'off' as const } } : {}),
    },
    own: { DEMO: { 'huly@even-keel': { TOOLSETS: 'issues' }, forgejo: { FORGEJO_WEBHOOK_SECRET: null } } },
    keys: { HULY_EMAIL: true, HULY_PASSWORD: true, FORGEJO_TOKEN: mode !== 'blocked', GITHUB_TOKEN: true },
    imports: { DEMO: ['sentry', 'db'] },
    gateway: mode !== 'gateway',
    marketplace: mode !== 'marketplace' && mode !== 'marketplace-missing-cli',
    missingClaude: mode === 'marketplace-missing-cli',
    probing: mode === 'probing',
    silent: mode === 'silent',
    browser: mode === 'browser',
    listsOwn: true,
  }
  if (mode === 'installing') Object.assign(catalog.packages[2]!, { installing: true, version: null })
  if (mode === 'installing' || mode === 'failed') {
    const state = mode === 'installing' ? { installing: true } : { error: notice('packages.copyFailed', { name: 'secrets@even-keel' }) }
    catalog.packages.push({ ...base, name: 'secrets@even-keel', kind: 'plugin', installed: false, version: null, default: true, settings: {}, servers: ['secrets'], extras: true, keys: [], ...state })
  }
  if (mode === 'browser' || mode === 'browserReady') catalog.packages.push({ ...base, name: BROWSER_PACKAGE, kind: 'plugin', version: '0.1.0', default: true, settings: {}, servers: ['browser'], extras: false, keys: [] })
  if (mode === 'chat') {
    const servers = ['tasks', 'logbook', 'secrets', 'context7', 'figma', 'browser', 'cloudflare', 'gitlab', 'grafana', 'jira', 'linear', 'notion', 'paperless', 'postgres', 'redis', 'sentry', 'slack', 'stripe', 'supabase', 'vercel']
    catalog.packages.push(
      ...servers.map((name, index) => ({ ...base, name: `${name}@example`, kind: 'plugin' as const, version: '1.0.0', default: index < 5, settings: {}, servers: [name], extras: false, keys: [] })),
      // Names met twice, which the menu tells apart by their source (BTN-2350): in two marketplaces, one of a long name, and as an MCP server.
      { ...base, name: 'github@example', kind: 'plugin', version: '1.0.0', default: false, settings: {}, servers: ['github'], extras: false, keys: [] },
      { ...base, name: 'browser@example-company-internal-developer-tools', kind: 'plugin', version: '1.0.0', default: false, settings: {}, servers: ['browser'], extras: false, keys: [] },
      { ...base, name: 'gitlab', kind: 'mcp', version: '1.0.0', default: false, settings: {}, servers: ['gitlab'], extras: false, keys: [] },
    )
  }
  if (mode === 'empty') {
    catalog.packages = []
    catalog.listsOwn = false
  }
  if (mode === 'noTracker') catalog.packages = catalog.packages.filter((each) => each.name !== 'huly@even-keel')
  if (mode === 'both') {
    catalog.packages.push({ ...base, name: TASKS_PACKAGE, kind: 'plugin', version: '0.2.4', default: false, settings: {}, servers: ['tasks'], extras: true, keys: [] })
    catalog.choices['DEMO'] = { ...catalog.choices['DEMO'], [TASKS_PACKAGE]: 'on' }
  }
  return viewOf(catalog, projects)
}

/** The row of an own plugin the catalog lacks, as the service's view gives it (`src/packages/own.ts`). */
function offeredRows(catalog: Catalog): PackageView[] {
  if (!catalog.listsOwn) return []
  return Object.entries(OWN)
    .map(([plugin, servers]) => ({ ...base, name: `${plugin}@even-keel`, kind: 'plugin' as const, offered: true as const, installed: false, version: null, default: false, settings: {}, servers, extras: true }))
    .filter((each) => !catalog.packages.some((known) => known.name === each.name))
}

function viewOf(catalog: Catalog, projects: string[]): PackagesView {
  const view: PackagesView & { catalog: Catalog } = {
    catalog,
    gateway: catalog.gateway ? null : notice('packages.port', { port: 4748 }),
    packages: [...catalog.packages.map(({ keys: _keys, ...each }) => each), ...offeredRows(catalog)],
    projects: Object.fromEntries(projects.map((project) => [project, projectOf(catalog, project)])),
    keys: Object.entries(catalog.keys).map(([name, set]) => ({
      name,
      set,
      packages: catalog.packages.filter((each) => each.keys.includes(name)).map((each) => each.name),
    })),
    available: [
      ...Object.keys(OWN).map((plugin) => ({ plugin, marketplace: 'even-keel' })),
      // Long enough for the search to matter, as the official marketplaces are.
      ...['playwright', 'context7', 'figma', 'sentry', 'supabase', 'vercel', 'stripe', 'notion', 'slack', 'asana', 'atlassian', 'firebase', 'gitlab', 'greptile'].map(
        (plugin) => ({ plugin, marketplace: 'claude-plugins-official' }),
      ),
    ].filter((each) => !catalog.packages.some((known) => known.name === `${each.plugin}@${each.marketplace}`)),
    marketplace: { name: 'even-keel', dir: 'C:\\even-keel', known: catalog.marketplace },
    imports: catalog.imports,
  }
  return view
}

function projectOf(catalog: Catalog, project: string): PackagesView['projects'][string] {
  const cells: Record<string, PackageCell> = {}
  for (const each of catalog.packages) {
    const choice = catalog.choices[project]?.[each.name] ?? null
    const enabled = !each.removed && (choice === null ? each.default : choice === 'on')
    const problems: PackageProblem[] = []
    if (each.installing) problems.push({ kind: 'installing' })
    else if (!each.installed) problems.push(each.error === null ? { kind: 'notInstalled' } : { kind: 'installFailed', notice: each.error })
    const missing = each.keys.filter((key) => !catalog.keys[key])
    if (missing.length > 0) problems.push({ kind: 'noKey', variables: missing })
    else if (catalog.probing && each.installed) problems.push({ kind: 'probing' })
    else if (catalog.silent && each.name === 'forgejo') problems.push({ kind: 'noResponse', servers: each.servers })
    if (catalog.browser && each.name === BROWSER_PACKAGE) {
      const lacking = { library: 'libnss3.so', command: 'sudo npx playwright-core install-deps chromium-headless-shell' }
      problems.push({ kind: 'browser', notice: project === 'DEMO' ? notice('browser.noLibraries', lacking) : notice('browser.installing', {}) })
    }
    if (each.extras && project === 'OPS') problems.push({ kind: 'unsupported', agent: 'Codex' })
    cells[each.name] = { choice, enabled, own: { ...catalog.own[project]?.[each.name] }, problems }
  }
  for (const each of offeredRows(catalog)) cells[each.name] = { choice: null, enabled: false, own: {}, problems: [] }
  // Even Keel's tasks server serves Huly too (BTN-874): either brings the tracker's tasks.
  const huly = cells['huly@even-keel']?.enabled === true
  const tasks = cells[TASKS_PACKAGE]?.enabled === true
  const problems: PackageProblem[] = !huly && !tasks ? [{ kind: 'noTrackerMcp', server: 'huly' }] : []
  const blocked = !catalog.gateway || problems.length > 0 || Object.values(cells).some((cell) => cell.enabled && cell.problems.some((each) => each.kind !== 'unsupported' && each.kind !== 'browser'))
  const tracker = { server: 'huly', brought: huly || tasks, also: 'tasks', ...(tasks && !huly ? { through: 'tasks' } : {}), ...(tasks && huly ? { both: true } : {}) }
  return { cells, problems, blocked, tracker }
}

/** The packages' commands; `null` for another command. */
export function fakePackagesCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (!name.startsWith('packages/')) return null
  const catalog = structuredClone((state.packages as PackagesView & { catalog: Catalog }).catalog)
  const target = catalog.packages.find((each) => each.name === body.name)
  const project = typeof body.project === 'string' ? body.project : undefined
  if (name === 'packages/server' && target !== undefined) throw fail('packages.exists', { name: target.name })
  if (['packages/remove', 'packages/project', 'packages/default'].includes(name) && target?.builtIn === true) throw fail('packages.builtIn', { name: target.name })
  const [plugin] = String(body.name).split('@')
  if (target === undefined && (body.choice === 'on' || body.on === true) && offeredRows(catalog).some((each) => each.name === body.name)) {
    return fakePackagesCommand(state, 'packages/plugin', { plugin, marketplace: 'even-keel', project })
  }
  if (name === 'packages/install' && target !== undefined) Object.assign(target, { installed: true, error: null })
  else if (name === 'packages/check') {
    // The fetched marketplace has a newer playwright again.
    const playwright = catalog.packages.find((each) => each.name === 'playwright@claude-plugins-official')
    if (playwright !== undefined && playwright.latest === null) playwright.latest = '1.2.0'
  } else if (name === 'packages/update' && target !== undefined) {
    if (target.latest === null) target.note = notice('packages.upToDate', { name: target.name })
    else {
      target.note = notice('packages.updated', { name: target.name, version: target.latest })
      target.version = target.latest
      target.latest = null
    }
  } else if (name === 'packages/marketplace') {
    if (catalog.missingClaude) throw fail('packages.marketplaceCliMissing', {})
    catalog.marketplace = true
  } else if (name === 'packages/remove') catalog.packages = catalog.packages.filter((each) => each !== target)
  else if (name === 'packages/plugin') {
    const plugin = `${String(body.plugin)}@${String(body.marketplace)}`
    catalog.packages.push({ ...base, name: plugin, kind: 'plugin', version: '0.1.0', default: project === undefined, settings: {}, servers: OWN[String(body.plugin)] ?? [String(body.plugin)], extras: true, keys: [] })
    if (project !== undefined) (catalog.choices[project] ??= {})[plugin] = 'on'
  } else if (name === 'packages/server') {
    catalog.packages.push({ ...base, name: String(body.name), kind: 'mcp', installed: false, version: null, installing: true, default: project === undefined, settings: {}, servers: [String(body.name)], extras: false, keys: [] })
    if (project !== undefined) (catalog.choices[project] ??= {})[String(body.name)] = 'on'
  } else if (name === 'packages/import' && project !== undefined) {
    for (const server of catalog.imports[project] ?? []) {
      catalog.packages.push({ ...base, name: server, kind: 'mcp', version: null, default: false, settings: {}, servers: [server], extras: false, keys: [] })
      ;(catalog.choices[project] ??= {})[server] = 'on'
    }
    catalog.imports = { ...catalog.imports, [project]: [] }
  } else if (name === 'packages/project' && project !== undefined) {
    const choices = (catalog.choices[project] ??= {})
    if (body.choice === 'on' || body.choice === 'off') choices[String(body.name)] = body.choice
    else delete choices[String(body.name)]
  } else if (name === 'packages/default' && target !== undefined) target.default = body.on === true
  else if (name === 'packages/scripts' && target !== undefined && target.scripts !== null) target.scripts = body.on === true
  else if (name === 'packages/setting' && target !== undefined) {
    const key = String(body.key)
    const value = typeof body.value === 'string' ? body.value : null
    const values = project === undefined ? target.settings : (((catalog.own[project] ??= {})[target.name] ??= {}))
    if (value === null) delete values[key]
    else values[key] = target.settings[key] === null ? null : value
  } else if (name === 'packages/key') catalog.keys[String(body.name)] = true
  else throw new Error(`fake: ${name} is not supported`)
  return { ...state, packages: viewOf(catalog, state.projects) }
}
