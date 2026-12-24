import { clipboard, Menu, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type { Texts } from './texts.js'
import type { AppWindow } from './window.js'

/** The right button on the hub's page, where the page has no menu of its own. */
export function showContextMenu(contents: WebContents, params: ContextMenuParams, window: AppWindow, texts: Texts): void {
  const { editFlags, linkURL, mediaType, srcURL, isEditable, selectionText, misspelledWord } = params
  const groups: MenuItemConstructorOptions[][] = [
    misspelledWord === ''
      ? []
      : [
          ...params.dictionarySuggestions.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
          { label: texts.addWord, click: () => void contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
        ],
    linkURL === '' ? [] : [{ label: texts.copyLink, click: () => clipboard.writeText(linkURL) }],
    mediaType !== 'image'
      ? []
      : [
          { label: texts.copyImage, click: () => contents.copyImageAt(params.x, params.y) },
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
  ]
  const items = groups.filter((group) => group.length > 0)
  if (items.length === 0) {
    const { navigationHistory } = contents
    items.push([
      { label: texts.back, enabled: navigationHistory.canGoBack(), click: () => window.back() },
      { label: texts.forward, enabled: navigationHistory.canGoForward(), click: () => window.forward() },
      { label: texts.reload, click: () => window.reload() },
    ])
  }
  Menu.buildFromTemplate(items.flatMap((group, index) => (index === 0 ? group : [{ type: 'separator' as const }, ...group]))).popup({ window: window.window })
}
