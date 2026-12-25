/** A file of the chat — one a session sent the user or one the user sent it — and how the page shows it (BTN-2217). */
import { createContext, useContext } from 'react'
import type { Share } from '../../../src/sessions/share.js'
import type { ChatTab } from './chatTabs.js'
import { fileName } from './feedLine.js'
import { splitName } from './fileTiles.js'

/** `other` — nothing the page can show: an archive, a table, a PDF, an unknown type. A press downloads it. */
export type FileKind = 'markdown' | 'html' | 'code' | 'text' | 'other'

const KINDS: [FileKind, RegExp][] = [
  ['markdown', /^(md|markdown|mdx)$/i],
  ['html', /^(html?|xhtml)$/i],
  [
    'code',
    /^([cm]?[jt]sx?|json[c5]?|css|scss|sass|less|vue|svelte|astro|py|rb|go|rs|java|kts?|cs|fs|c|h|cc|cpp|hpp|m|mm|swift|php|sh|bash|zsh|fish|ps1|psm1|bat|cmd|sql|ya?ml|toml|xml|svg|lua|pl|r|dart|exs?|erl|hs|scala|clj|graphql|proto|tf|gradle|diff|patch|cmake)$/i,
  ],
  ['text', /^(txt|text|log|out|err|ini|cfg|conf|env|properties|rst|adoc|tex|srt|vtt|jsonl|ndjson|lock)$/i],
]
/** Known names with no extension of their own. */
const CODE_NAME = /^(Makefile|Dockerfile|Containerfile|Jenkinsfile|Vagrantfile|Rakefile|Gemfile|Caddyfile|Procfile)$/i
const TEXT_NAME = /^(LICENSE|README|CHANGELOG|NOTICE|AUTHORS|COPYING|CODEOWNERS|\.env(\..+)?|\.[a-z]+(ignore|rc|config|attributes)|\.npmrc|\.nvmrc|\.editorconfig)$/i

export function fileKind(name: string): FileKind {
  if (CODE_NAME.test(name)) return 'code'
  if (TEXT_NAME.test(name)) return 'text'
  const { ext } = splitName(name)
  return KINDS.find(([, exts]) => exts.test(ext))?.[0] ?? 'other'
}

/** Whether a file has both a rendered look and its text: only then its tab has "Preview / Source". */
export const hasSource = (kind: FileKind): boolean => kind === 'markdown' || kind === 'html'

/** Which of the two a tab shows. */
export type FileLook = 'preview' | 'source'

/** What names a file to the service: the call that sent it and its place there, or its name in the inbox — never a path. */
export type FileSource = { session: string; name: string } & ({ tool: string; index: number } | { tool?: undefined; index?: undefined })

/** The `ref` of a file's tab: the same file has the same one, so a second press goes to the tab already open. */
export function fileRef({ session, name, tool, index }: FileSource): string {
  return (tool === undefined ? ['sent', session, name] : ['shared', session, tool, String(index), name]).map(encodeURIComponent).join('/')
}

export function parseFileRef(ref: string): FileSource | null {
  let parts: string[]
  try {
    parts = ref.split('/').map(decodeURIComponent)
  } catch {
    return null
  }
  const [from, session, ...rest] = parts
  if (from === 'sent' && rest.length === 1) return { session: session!, name: rest[0]! }
  if (from === 'shared' && rest.length === 3 && /^\d+$/.test(rest[1]!)) return { session: session!, tool: rest[0]!, index: Number(rest[1]), name: rest[2]! }
  return null
}

export interface FileUrls {
  sharedUrl(session: string, tool: string, index: number): string
  sentFileUrl(session: string, name: string): string
}

export const fileUrl = (source: FileSource, urls: FileUrls): string =>
  source.tool === undefined ? urls.sentFileUrl(source.session, source.name) : urls.sharedUrl(source.session, source.tool, source.index)

export interface ChatFile {
  ref: string
  name: string
  url: string
  /** Where it lies on the session's machine: to open its HTML in the session's browser, which checks the path itself, and to name the file to the agent. */
  path: string
  /** The user sent it: the service may not have it yet, so a 404 is asked again. */
  sent: boolean
}

export function sentFile(path: string, session: string, urls: FileUrls): ChatFile {
  const source = { session, name: fileName(path) }
  return { ref: fileRef(source), name: source.name, url: fileUrl(source, urls), path, sent: true }
}

export function sharedFile(share: Share, tool: string, index: number, session: string, urls: FileUrls): ChatFile {
  const named = share.files[index]!
  const source = { session, tool, index, name: fileName(named) }
  const path = /^(?:[a-z]:)?[\\/]/i.test(named) || share.folder === '' ? named : `${share.folder.replace(/[\\/]$/, '')}/${named}`
  return { ref: fileRef(source), name: source.name, url: fileUrl(source, urls), path, sent: false }
}

/** The tab of an HTML knows its path too: it goes to the session's browser once there is one. */
export const fileTab = ({ ref, name, path }: ChatFile): ChatTab => ({ kind: 'file', ref, title: name, ...(fileKind(name) === 'html' ? { file: { ref, path } } : { path }) })

/** The tab that shows the file already: its own, the page of the browser its HTML went to, or the one it was opened in from the person's device. */
export const tabOfFile = (tabs: ChatTab[], file: Pick<ChatFile, 'ref'>): ChatTab | undefined => tabs.find((tab) => (tab.kind === 'file' && tab.ref === file.ref) || tab.file?.ref === file.ref)

/** The chat the files belong to; `null` — a feed with no window around it: its files are only named or downloaded. */
export interface ChatFilesState {
  shared(share: Share, tool: string, index: number): ChatFile
  sent(path: string): ChatFile
  /** Shows a file beside the chat, at a place among the tabs; it ends once its tab is there. */
  open(file: ChatFile, at?: number): Promise<void>
}

export const ChatFiles = createContext<ChatFilesState | null>(null)
export const useChatFiles = () => useContext(ChatFiles)
