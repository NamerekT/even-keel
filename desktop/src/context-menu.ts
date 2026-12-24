import { clipboard, Menu, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type { SiteTab } from './site-tab.js'
import type { Texts } from './texts.js'
import { siteOf } from './rules.js'
import type { AppWindow } from './window.js'

/** What stands under the pointer: a word, a link, a picture, a field or a selection, a group each. */
function thingsAt(contents: WebContents, { x, y, dictionarySuggestions, editFlags, linkURL, mediaType, srcURL, isEditable, selectionText, misspelledWord }: ContextMenuParams, texts: Texts, ofLink: (url: string) => MenuItemConstructorOptions[] = () => []): MenuItemConstructorOptions[][] {
  return [
    misspelledWord === ''
      ? []
      : [
          ...dictionarySuggestions.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
          { label: texts.addWord, click: () => void contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
        ],
    linkURL === '' ? [] : [...ofLink(linkURL), { label: texts.copyLink, click: () => clipboard.writeText(linkURL) }],
    mediaType !== 'image'
      ? []
      : [
          { label: texts.copyImage, click: () => contents.copyImageAt(x, y) },
          { label: texts.saveImage, click: () => contents.downloadURL(srcURL) },
        ],
    isEditable
      ? [
          { label: texts.cut, enabled: editFlags.canCut, click: () => contents.cut() },
          { label: texts.copy, enabled: editFlags.canCopy, click: () => contents.copy() },
          { label: texts.paste, enabled: editFlags.canPaste, click: () => contents.paste() },
          { label: texts.selectAll, enabled: editFlags.canSelectAll, click: () => contents.selectAll() },
        ]
      : selectionText.trim() === ''
        ? []
        : [{ label: texts.copy, click: () => contents.copy() }],
  ].filter((group) => group.length > 0)
}

const separated = (groups: MenuItemConstructorOptions[][]): MenuItemConstructorOptions[] => groups.flatMap((group, index) => (index === 0 ? group : [{ type: 'separator' as const }, ...group]))

/** The right button on the hub's page, where the page has no menu of its own. */
export function showContextMenu(contents: WebContents, params: ContextMenuParams, window: AppWindow, texts: Texts): void {
  const items = thingsAt(contents, params, texts)
  if (items.length === 0) {
    const { navigationHistory } = contents
    items.push([
      { label: texts.back, enabled: navigationHistory.canGoBack(), click: () => window.back() },
      { label: texts.forward, enabled: navigationHistory.canGoForward(), click: () => window.forward() },
      { label: texts.reload, click: () => window.reload() },
    ])
  }
  Menu.buildFromTemplate(separated(items)).popup({ window: window.window })
}

/** The right button on a site in a tab of the app. */
export function showSiteMenu(tab: SiteTab, params: ContextMenuParams, texts: Texts, openTab: (url: string) => void): void {
  const { contents, window } = tab
  const { navigationHistory } = contents
  const items = thingsAt(contents, params, texts, (url) => (siteOf(url) === null ? [] : [{ label: texts.openInTab, click: () => openTab(url) }]))
  if (items.length === 0) {
    items.push([
      { label: texts.back, enabled: navigationHistory.canGoBack(), click: () => tab.go('back') },
      { label: texts.forward, enabled: navigationHistory.canGoForward(), click: () => tab.go('forward') },
      { label: texts.reload, click: () => tab.go('reload') },
    ])
  }
  items.push([{ label: texts.inspect, click: () => tab.inspect(params.x, params.y) }])
  Menu.buildFromTemplate(separated(items)).popup(window === null ? {} : { window })
}
