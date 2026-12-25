/**
 * A real browser behind the live tab of `dev:fake`, without a session (BTN-2221, `docs/browser/live.md`):
 *
 *   npx tsx scripts/tab-bench.ts                              # the tabs' routes on :5198, a site to try on :5197
 *   EVEN_KEEL_URL=http://127.0.0.1:5198 npm run dev:fake      # then /p/ABC?panel=real#ABC-5
 *
 * `POST :5198/agent` with `{act: [steps]}`, `{open: url}` or `{look: {}}` is the agent's call on the tab `main`, or `tab`.
 */
import { mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import { ALL_FREE, testEngine } from '../src/browser/engine.fixture.js'
import { Browsers } from '../src/browser/host.js'
import type { Step } from '../src/browser/steps.js'
import { readJsonBody, sendFailure, sendJson } from '../src/server-response.js'
import { tabRoute } from '../src/server-tab.js'
import { TabWatches } from '../src/service/tab-watches.js'

const PORT = 5198
const SITE_PORT = 5197
const SITE = `http://127.0.0.1:${SITE_PORT}/`
const caller = { project: 'bench', task: 'ABC-5' }

const SHOP = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shop bench</title>
<style>body{font:16px system-ui,sans-serif;margin:24px;background:#f6f5f1;color:#222}input,select,textarea,button{font:inherit;padding:6px 10px;margin:4px 0}
label{display:block}#wide{height:1400px;background:linear-gradient(#e8f0ec,#c9dbd3)}#log{position:fixed;right:8px;top:8px;width:220px;font:12px monospace;white-space:pre-wrap}
@media (prefers-color-scheme:dark){:root{color-scheme:dark}body{background:#14211c;color:#e6e6e6}#wide{background:linear-gradient(#1b2b25,#10201a)}a{color:#8fd3bd}}</style>
<h1>Shop</h1><p id="text">Lamp for the desk, 680, in stock.</p>
<label>Name <input id="name"></label><label>Password <input id="password" type="password"></label>
<label>Colour <select id="colour"><option>White<option>Black<option>Green</select></label>
<label>City <input id="city" list="cities"></label><datalist id="cities"><option value="Berlin" label="Germany"><option value="Bern" label="Switzerland"><option value="Bergen" label="Norway"><option value="Paris" label="France"></datalist>
<label>Day <input id="day" type="date" min="2026-01-01"></label><label>Tint <input id="tint" type="color"></label>
<label>Note <textarea id="note" rows="3"></textarea></label>
<button id="pay">Pay</button> <a href="/second">Second page</a> <a id="blank" href="/second" target="_blank">New tab</a> <button id="window" onclick="window.open('/second')">New window</button> <a href="/export.csv" download>Export</a> <input id="files" type="file" multiple>
<pre id="log"></pre><div id="wide"></div>
<script>const log=document.getElementById('log');window.events=[];for(const type of ['pointerdown','click','dblclick','contextmenu','input','keydown','paste','change','touchstart'])
addEventListener(type,(e)=>{const at=e.target.id||e.target.tagName;const what=type+' '+at+(e.key?' '+e.key:'');window.events.push(what);log.textContent=window.events.slice(-12).join('\\n')},true)
addEventListener('contextmenu',(e)=>e.preventDefault())</script>`

function serveSite(request: IncomingMessage, response: ServerResponse): void {
  if (request.url === '/export.csv') return void response.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="export.csv"' }).end('name,price\nLamp,680\n')
  const second = request.url === '/second'
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(second ? '<title>Second</title><h1>Second page</h1><a href="/">Back to the shop</a>' : SHOP)
}

const dir = resolve('.temp/tab-bench')
const folder = join(dir, 'session')
mkdirSync(folder, { recursive: true })
const engine = testEngine()
if (engine === undefined) throw new Error('no headless shell: npx playwright install chromium-headless-shell')

const browsers = new Browsers({
  ...ALL_FREE,
  dir,
  env: () => process.env,
  live: () => new Set([caller.task]),
  log: console.log,
  onChange: () => {},
  folder: () => folder,
  engine: { ready: async () => engine, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
})
const tabs = {
  place: async (session: string, name: string) => ({ key: `${session} ${name}`, name, open: (sink: Parameters<Browsers['watch']>[2], cast?: Parameters<Browsers['watch']>[3]) => browsers.watch(caller, name, sink, cast) }),
  watches: new TabWatches(),
  download: async (_session: string, name: string, id: string) => {
    throw new Error(`the bench does not serve ${name}/${id}`)
  },
  show: async () => 'main',
  open: (_session: string, name: string, url: string | null) => browsers.openFor({ ...caller, name }, url),
  close: (_session: string, name: string) => browsers.closeFor({ ...caller, name }),
  install: async () => {},
}

async function agent(request: IncomingMessage): Promise<unknown> {
  const { tab = 'main', open, act, look } = (await readJsonBody(request, 65_536)) as { tab?: string; open?: string; act?: Step[]; look?: object }
  if (open !== undefined) return browsers.open(caller, tab, open)
  if (act !== undefined) return browsers.act(caller, tab, act)
  return browsers.look(caller, tab, look ?? {})
}

createServer(serveSite).listen(SITE_PORT, '127.0.0.1')
createServer((request, response) => {
  const url = new URL(request.url ?? '/', SITE)
  const answer = async () => {
    if (url.pathname === '/agent') return sendJson(response, 200, { answer: await agent(request) })
    if (!(await tabRoute({ tabs, hub: { alongside: () => () => {} } }, request, response, url, undefined))) response.writeHead(404).end()
  }
  answer().catch((error: unknown) => sendFailure(response, error))
}).listen(PORT, '127.0.0.1')
console.log(await browsers.open(caller, 'main', SITE))
console.log(`tabs on :${PORT}, the site on ${SITE}`)

process.once('SIGINT', () => void browsers.close().finally(() => process.exit(0)))
process.once('SIGTERM', () => void browsers.close().finally(() => process.exit(0)))
