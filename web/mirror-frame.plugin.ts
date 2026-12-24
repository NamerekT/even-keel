import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'vite'
import { FRAME_SCRIPT } from './src/mirror/page.js'

const ENTRY = fileURLToPath(new URL('./src/mirror/frame.ts', import.meta.url))

const SLOW = 'const prospectiveSiblings = Array.isArray(parent.childNodes) ? parent.childNodes : Array.from(parent.childNodes);'
const FAST = 'const prospectiveSiblings = parentSn.tagName === "textarea" || parentSn.tagName === "style" ? Array.from(parent.childNodes) : [];'

/**
 * The library lists every neighbour of each text it adds and looks at them only in a `textarea` and a `style`: a page that
 * writes 600 words anew took 100 ms of it, and takes 17 (BTN-2369). Another version without this line stops the build.
 */
export function quickTexts(): Plugin {
  return {
    name: 'mirror-quick-texts',
    transform: (code, id) => {
      if (!/[\\/]@rrweb[\\/]replay[\\/]/.test(id) || !id.split('?')[0]!.endsWith('.js')) return null
      if (code.split(SLOW).length !== 2) throw new Error('@rrweb/replay adds texts another way now: look at quickTexts')
      return { code: code.replace(SLOW, FAST), map: null }
    },
  }
}

/** The script of the live tab's mirror as one classic file: its frame has no origin, and a module would need one to be let in. `null` — only its text. */
export async function buildMirrorFrame(outDir: string | null): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    plugins: [quickTexts()],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { outDir: outDir ?? undefined, write: outDir !== null, emptyOutDir: false, copyPublicDir: false, lib: { entry: ENTRY, formats: ['iife'], name: 'evenKeelMirror', fileName: () => FRAME_SCRIPT.slice(1) } },
  })
  const [output] = Array.isArray(result) ? result : [result]
  const chunk = output !== undefined && 'output' in output ? output.output.find((each) => each.type === 'chunk') : undefined
  if (chunk?.type !== 'chunk') throw new Error('the script of the mirror was not built')
  return chunk.code
}

/** Builds the script beside the page's own files, and gives it to the dev server. */
export function mirrorFrame(): Plugin {
  let outDir = ''
  let text: Promise<string> | undefined
  return {
    name: 'mirror-frame',
    configResolved: (config) => void (outDir = fileURLToPath(new URL(`${config.build.outDir}/`, `file://${config.root}/`))),
    writeBundle: async () => void (await buildMirrorFrame(outDir)),
    configureServer: (server) => {
      server.watcher.on('change', (path) => {
        if (/[\\/]src[\\/](mirror|pages[\\/]liveInput|browser)/.test(path)) text = undefined
      })
      server.middlewares.use(FRAME_SCRIPT, (_request, response) => {
        text ??= buildMirrorFrame(null)
        text.then(
          (code) => response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(code),
          (error: unknown) => {
            text = undefined
            response.writeHead(500).end(String(error))
          },
        )
      })
    },
  }
}
