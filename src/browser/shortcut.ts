const [CTRL, META] = [2, 4]

/** What Chromium on macOS does with Cmd only when it is told the command: elsewhere the key itself is enough. */
const MAC_COMMANDS: Record<string, string> = {
  a: 'selectAll',
  c: 'copy',
  x: 'cut',
  v: 'paste',
  z: 'undo',
  'shift+z': 'redo',
  arrowleft: 'moveToLeftEndOfLine',
  arrowright: 'moveToRightEndOfLine',
  arrowup: 'moveToBeginningOfDocument',
  arrowdown: 'moveToEndOfDocument',
  'shift+arrowleft': 'moveToLeftEndOfLineAndModifySelection',
  'shift+arrowright': 'moveToRightEndOfLineAndModifySelection',
  'shift+arrowup': 'moveToBeginningOfDocumentAndModifySelection',
  'shift+arrowdown': 'moveToEndOfDocumentAndModifySelection',
  backspace: 'deleteToBeginningOfLine',
}

/** A person's key as the browser of `platform` takes it: their main modifier is Cmd on a Mac and Ctrl elsewhere, whatever they sit at. */
export function shortcutOf({ code, key, mods = 0, primary }: { code: string; key: string; mods?: number; primary?: boolean }, platform: NodeJS.Platform): { modifiers: number; commands?: string[] } {
  if (primary !== true) return { modifiers: mods }
  if (platform !== 'darwin') return { modifiers: mods | CTRL }
  // By the place of the key: under a Cyrillic layout its letter is another.
  const name = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? key.toLowerCase()
  const command = MAC_COMMANDS[`${(mods & 8) !== 0 ? 'shift+' : ''}${name}`]
  return { modifiers: mods | META, ...(command !== undefined && { commands: [command] }) }
}
