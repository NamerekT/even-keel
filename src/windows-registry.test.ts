import { describe, expect, it } from 'vitest'
import { exportedValueOf } from './windows-registry.js'

/** `reg export` writes UTF-16LE with a BOM whatever the console's code page. */
const exported = (...lines: string[]) => Buffer.from(`\uFEFF${['Windows Registry Editor Version 5.00', '', ...lines, '', ''].join('\r\n')}`, 'utf16le')

/** A REG_EXPAND_SZ as `reg export` writes it: `hex(2):` UTF-16LE bytes with their closing null, 25 a line. */
function expandLine(name: string, value: string): string {
  const bytes = [...Buffer.from(`${value}\0`, 'utf16le')].map((byte) => byte.toString(16).padStart(2, '0'))
  const rows: string[] = []
  for (let at = 0; at < bytes.length; at += 25) rows.push(bytes.slice(at, at + 25).join(','))
  return `"${name}"=hex(2):${rows.join(',\\\r\n  ')}`
}

describe('exportedValueOf', () => {
  it('reads a REG_SZ with non-Latin letters, which `reg query` turns into question marks under code page 437', () => {
    const file = exported('[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run]', '"Other"="C:\\\\Tools\\\\other.exe"', '"EvenKeel"="\\"C:\\\\Users\\\\Джон Доу\\\\AppData\\\\Local\\\\even-keel\\\\service\\\\EvenKeel.exe\\" --tray"')
    expect(exportedValueOf(file, 'EvenKeel')).toEqual({ expand: false, value: '"C:\\Users\\Джон Доу\\AppData\\Local\\even-keel\\service\\EvenKeel.exe" --tray' })
    expect(exportedValueOf(file, 'evenkeel')?.value).toContain('Джон Доу')
  })

  it('decodes a REG_EXPAND_SZ written as hex(2) over several lines', () => {
    const path = '%SystemRoot%\\system32;C:\\Users\\Джон Доу\\AppData\\Local\\Programs\\Git\\cmd;%USERPROFILE%\\.local\\bin'
    const file = exported('[HKEY_CURRENT_USER\\Environment]', '"TEMP"=hex(2):25,00,00,00', expandLine('Path', path), '"OneDrive"="C:\\\\Users\\\\x\\\\OneDrive"')
    expect(exportedValueOf(file, 'Path')).toEqual({ expand: true, value: path })
  })

  it('reads only the exported key itself, not its subkeys, and no value of another type', () => {
    const file = exported('[HKEY_CURRENT_USER\\Software\\Probe]', '"Count"=dword:00000001', '"Bytes"=hex:01,02', '@="default"', '', '[HKEY_CURRENT_USER\\Software\\Probe\\Sub]', '"Path"="C:\\\\sub"')
    expect(exportedValueOf(file, 'Count')).toBeNull()
    expect(exportedValueOf(file, 'Bytes')).toBeNull()
    expect(exportedValueOf(file, 'Path')).toBeNull()
    expect(exportedValueOf(Buffer.alloc(0), 'Path')).toBeNull()
  })

  it('takes a value name with escaped quotes and an empty value', () => {
    const file = exported('[HKEY_CURRENT_USER\\Software\\Probe]', '"Say \\"hi\\""="C:\\\\a"', '"Empty"=""')
    expect(exportedValueOf(file, 'Say "hi"')).toEqual({ expand: false, value: 'C:\\a' })
    expect(exportedValueOf(file, 'Empty')).toEqual({ expand: false, value: '' })
  })
})
