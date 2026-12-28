/** Builds a mock (`npm run mock`, docs/web/mocks.md): one HTML of the page's real components with a bar of switches. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { build, type Plugin } from 'vite'
import { ROOT } from './shot-step.ts'

const SRC = join(ROOT, 'web/src')
const PUBLIC = join(ROOT, 'web/public')

export interface BuiltMock {
  html: string
  /** The files of `web/src` the mock has its own versions of, relative to it. */
  replaced: string[]
}

/** The folder of a mock's own versions of page files: `rail.tsx` has them in `rail.over/`, at their paths in `web/src`. */
export const overOf = (file: string): string => file.replace(/\.tsx?$/, '.over')

/** With replaced files the page of today goes in as well, for the bar's `look`. */
export async function buildMock(file: string, over = overOf(file)): Promise<BuiltMock> {
  const wanted = filesIn(over)
  const astray = wanted.filter((path) => !existsSync(join(SRC, path)))
  if (astray.length > 0) throw new Error(`no such file in web/src to replace: ${astray.join(', ')}`)

  const used = new Set<string>()
  const mock = await bundle(file, over, used)
  const unused = wanted.filter((path) => !used.has(path))
  if (unused.length > 0) throw new Error(`replaced, but nothing in the mock uses it: ${unused.join(', ')}`)
  const pages = { mock, ...(wanted.length > 0 && { today: await bundle(file, null, new Set()) }) }

  const packed = Object.fromEntries(Object.entries(pages).map(([name, html]) => [name, gzipSync(html, { level: 9 }).toString('base64')]))
  const html = readFileSync(join(ROOT, 'scripts/mock.shell.html'), 'utf8').replace('__PACKED__', () => JSON.stringify(packed))
  return { html, replaced: wanted }
}

function filesIn(over: string): string[] {
  if (!existsSync(over)) return []
  return readdirSync(over, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(over, path)).isFile())
    .map((path) => path.replaceAll('\\', '/'))
}

async function bundle(file: string, over: string | null, used: Set<string>): Promise<string> {
  const built = await build({
    configFile: false,
    root: join(ROOT, 'web'),
    logLevel: 'error',
    mode: 'fake',
    publicDir: false,
    plugins: [...(over === null ? [] : [replacing(over, used)]), react()],
    build: {
      write: false,
      assetsInlineLimit: Infinity,
      cssCodeSplit: false,
      chunkSizeWarningLimit: Infinity,
      rolldownOptions: { input: resolve(file), output: { codeSplitting: false } },
    },
  })
  const files = [built].flat().flatMap((each) => ('output' in each ? each.output : []))
  const css = files.flatMap((each) => (each.type === 'asset' && each.fileName.endsWith('.css') ? [String(each.source)] : [])).join('\n')
  const js = files.flatMap((each) => (each.type === 'chunk' ? [each.code] : [])).join('\n')
  const first = readFileSync(join(ROOT, 'scripts/mock.frame.js'), 'utf8')
  return `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>${touchByWidth(css)}\n${PHONE_SCROLL}</style><script>${first}</script></head>
<body><div id="root"></div><script type="module">${inScript(withPictures(touchByWidth(js)))}</script></body></html>`
}

/** Gives the mock's version of a page file under the file's own name, so that its imports stay as they are. */
function replacing(over: string, used: Set<string>): Plugin {
  const versionOf = (path: string): string | undefined => {
    const at = relative(SRC, path).replaceAll('\\', '/')
    const version = join(over, at)
    if (at.startsWith('..') || !existsSync(version)) return undefined
    used.add(at)
    return version
  }
  return {
    name: 'mock-replacing',
    enforce: 'pre',
    load(id) {
      if (id.includes('?') || id.startsWith('\0')) return undefined
      const version = versionOf(id)
      if (!id.endsWith('.css')) return version === undefined ? undefined : readFileSync(version, 'utf8')
      // Vite reads an `@import` from the disk by itself, past this hook.
      const own = readFileSync(version ?? id, 'utf8')
      const css = own.replace(/@import '(\.[^']+)'/g, (line, path: string) => {
        const other = versionOf(resolve(dirname(id), path))
        return other === undefined ? line : `@import '${other.replaceAll('\\', '/')}'`
      })
      return version === undefined && css === own ? undefined : css
    },
  }
}

/** A frame cannot turn a mouse into a finger, so a phone's width stands for it (`NARROW`, web/src/layout/useNarrow.ts). */
function touchByWidth(text: string): string {
  return text.replace(/\((?:hover|pointer):\s*(none|coarse|hover|fine)\)/g, (_, kind: string) =>
    kind === 'none' || kind === 'coarse' ? '(max-width: 760px)' : '(min-width: 761px)')
}

/** A phone's scrollbars take no room; a desktop's in the narrow frame would. */
const PHONE_SCROLL = '@media (max-width: 760px) { * { scrollbar-width: none !important } }'

function withPictures(js: string): string {
  return js.replace(/(["'`])\/([\w-]+\.(svg|png))\1/g, (whole, quote: string, name: string, kind: string) => {
    if (!existsSync(join(PUBLIC, name))) return whole
    return `${quote}data:image/${kind === 'svg' ? 'svg+xml' : kind};base64,${readFileSync(join(PUBLIC, name)).toString('base64')}${quote}`
  })
}

const inScript = (js: string): string => js.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--')
