import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compareVersions, isPrerelease } from '../src/updates/release.js'
import { loadedByDesktop } from './desktop-files.js'

/**
 * The desktop app's three files into the GitHub release of a tag (docs/releases.md, "The desktop app"): the files of
 * the release before when the app is the same, otherwise a new installer. The job `desktop` of publish.yml runs it.
 *
 * usage: npm run desktop-release -- <tag> [--previous]
 *   --previous: the files of the release before whatever changed, for a tag whose installer does not build
 * Needs gh signed in with the right to write releases; a build needs Windows and the tag checked out.
 */
const REPO = process.env.GH_REPO ?? 'NamerekT/even-keel'
const ROOT = join(import.meta.dirname, '..')
const APP = join(ROOT, 'desktop')
const FEED = 'latest.yml'
const SOURCE = 'evenKeelSource'

export interface Release {
  tag: string
  prerelease: boolean
  assets: string[]
}

export interface Previous {
  tag: string
  /** The app's version. */
  version: string
}

export type Plan = { kind: 'build'; version: string } | { kind: 'copy'; from: string; version: string }

/** `latest.yml` is the last: an app that finds it can download the rest. */
export const filesOf = (version: string): string[] => [`Even-Keel-Setup-${version}.exe`, `Even-Keel-Setup-${version}.exe.blockmap`, FEED]

/** The app's version in a release that has all three files. */
function versionIn({ assets }: Release): string | null {
  const versions = assets.map((name) => /^Even-Keel-Setup-(.+)\.exe$/.exec(name)?.[1]).filter((version) => version !== undefined)
  return versions.find((version) => filesOf(version).every((name) => assets.includes(name))) ?? null
}

/** The newest release before the tag that has the app, a draft too; candidates do not count. */
export function previousOf(tag: string, releases: Release[]): Previous | null {
  const before = releases
    .filter((each) => !each.prerelease && !isPrerelease(each.tag) && (compareVersions(each.tag, tag) ?? 0) < 0)
    .sort((a, b) => compareVersions(b.tag, a.tag) ?? 0)
  for (const each of before) {
    const version = versionIn(each)
    if (version !== null) return { tag: each.tag, version }
  }
  return null
}

/** The version of `desktop/package.json` when it was raised, otherwise the next patch: a changed app under the old version would reach nobody. */
export function planOf({ tag, packaged, source, previous }: { tag: string; packaged: string; source: string; previous: (Previous & { source: string | null }) | null }): Plan {
  if (previous !== null && previous.source === source) return { kind: 'copy', from: previous.tag, version: previous.version }
  const raised = previous === null || (compareVersions(packaged, previous.version) ?? 0) > 0
  const version = raised ? packaged : previous.version.replace(/\d+$/, (patch) => String(Number(patch) + 1))
  return { kind: 'build', version: isPrerelease(tag) ? `${version}${tag.slice(tag.indexOf('-'))}` : version }
}

/** What the installer of this `latest.yml` was made of; the app's updater passes the line over. */
export const sourceIn = (yml: string): string | null => new RegExp(`^${SOURCE}: (\\w+)\\r?$`, 'm').exec(yml)?.[1] ?? null
export const withSource = (yml: string, source: string): string => `${yml}${yml.endsWith('\n') ? '' : '\n'}${SOURCE}: ${source}\n`

const said = (command: string, args: string[]): string =>
  execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const gh = (...args: string[]): void => void execFileSync('gh', args, { cwd: ROOT, stdio: 'inherit' })

/** One string through a shell: `npm` is a .cmd file on Windows. */
function npm(command: string): void {
  const { status } = spawnSync(`npm ${command}`, { cwd: APP, stdio: 'inherit', shell: true })
  if (status !== 0) throw new Error(`npm ${command} failed`)
}

/**
 * What makes the app another one. Not the English messages of the service: they come with a module the app loads, it
 * shows next to none of them, and every release changes some.
 */
export const isSource = (path: string): boolean => !/\.(?:test|fixture)\.ts$/.test(path) && !/^src\/notice\/en[^/]*\.ts$/.test(path)

function sources(): string[] {
  const own = said('git', ['ls-files', 'desktop']).split('\n')
  return [...new Set([...own, ...loadedByDesktop().files, 'web/public/icon-512.png'])].filter(isSource).sort()
}

/** Of git's own hashes: the same on every system, whatever its line endings. */
const digestOf = (paths: string[]): string => createHash('sha256').update(said('git', ['ls-tree', 'HEAD', '--', ...paths])).digest('hex')

function releasesNow(): Release[] {
  const pages = JSON.parse(said('gh', ['api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`])) as { tag_name: string; prerelease: boolean; assets: { name: string; state: string }[] }[][]
  return pages.flat().map(({ tag_name, prerelease, assets }) => ({ tag: tag_name, prerelease, assets: assets.filter(({ state }) => state === 'uploaded').map(({ name }) => name) }))
}

function download(tag: string, names: string[], folder: string): void {
  gh('release', 'download', tag, '--repo', REPO, '--dir', folder, '--clobber', ...names.flatMap((name) => ['--pattern', name]))
}

function build(tag: string, version: string, paths: string[], source: string): string {
  if (said('git', ['rev-parse', 'HEAD']) !== said('git', ['rev-parse', '--verify', `${tag}^{commit}`])) throw new Error(`the installer of ${tag} is built from its own commit: check the tag out`)
  if (said('git', ['status', '--porcelain', '--', ...paths]) !== '') throw new Error('the files of the app have changes that are not committed')
  const folder = join(APP, 'release')
  rmSync(folder, { recursive: true, force: true })
  if (!existsSync(join(APP, 'node_modules', 'electron'))) npm('ci')
  npm(`run installer -- -c.extraMetadata.version=${version}`)
  const feed = join(folder, FEED)
  writeFileSync(feed, withSource(readFileSync(feed, 'utf8'), source))
  return folder
}

function main(args: string[]): void {
  const tag = args.find((arg) => !arg.startsWith('--'))
  if (tag === undefined || compareVersions(tag, tag) === null) throw new Error('name the release tag, such as v0.5.0')
  const releases = releasesNow()
  const own = releases.find((each) => each.tag === tag)
  const there = own === undefined ? null : versionIn(own)
  if (there !== null) return console.log(`${tag} has the app ${there} already; to replace it, delete ${FEED} from the release first`)

  const copies = join(ROOT, '.temp', 'desktop-release')
  rmSync(copies, { recursive: true, force: true })
  mkdirSync(copies, { recursive: true })
  const found = previousOf(tag, releases)
  if (found !== null) download(found.tag, [FEED], copies)
  const previous = found === null ? null : { ...found, source: sourceIn(readFileSync(join(copies, FEED), 'utf8')) }

  const paths = sources()
  const source = digestOf(paths)
  const { version: packaged } = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { version: string }
  if (args.includes('--previous') && previous === null) throw new Error(`no release before ${tag} has the app`)
  const plan: Plan = args.includes('--previous') ? { kind: 'copy', from: previous!.tag, version: previous!.version } : planOf({ tag, packaged, source, previous })

  console.log(plan.kind === 'copy' ? `${tag}: the app ${plan.version} as it is in ${plan.from}` : `${tag}: a new installer, the app ${plan.version}`)
  const files = filesOf(plan.version)
  if (plan.kind === 'copy') download(plan.from, files, copies)
  const folder = plan.kind === 'copy' ? copies : build(tag, plan.version, paths, source)

  if (own === undefined) gh('release', 'create', tag, '--repo', REPO, '--verify-tag', '--draft', ...(isPrerelease(tag) ? ['--prerelease'] : []), '--title', tag, '--notes', '')
  for (const name of files) gh('release', 'upload', tag, '--repo', REPO, '--clobber', join(folder, name))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(`desktop-release: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
