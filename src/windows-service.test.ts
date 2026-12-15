import { describe, expect, it } from 'vitest'
import { exportedValueOf } from './windows-registry.js'
import { serviceRootOf } from './windows-service.js'

const cyrillicRoot = 'C:\\Users\\Пользователь\\AppData\\Roaming\\npm\\node_modules\\even-keel'
const node = 'C:\\Program Files\\nodejs\\node.exe'
const exe = 'C:\\Users\\Пользователь\\AppData\\Local\\even-keel\\service\\EvenKeelService.exe'

/** A `reg export` of the service's key as `install.ps1` leaves it: `New-Service` writes `ImagePath` as `REG_EXPAND_SZ`. */
function exported(imagePath: string): Buffer {
  const bytes = [...Buffer.from(`${imagePath}\0`, 'utf16le')].map((byte) => byte.toString(16).padStart(2, '0'))
  const lines = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\EvenKeel]',
    '"Type"=dword:00000010',
    `"ImagePath"=hex(2):${bytes.slice(0, 20).join(',')},\\`,
    `  ${bytes.slice(20).join(',')}`,
    '"DisplayName"="Even Keel"',
    '',
    '[HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\EvenKeel\\Security]',
    '"Security"=hex:01,00,14,80',
    '',
  ]
  return Buffer.concat([Buffer.from('﻿', 'utf16le'), Buffer.from(lines.join('\r\n'), 'utf16le')])
}

describe('serviceRootOf', () => {
  it('takes the root, the argument after the exe, with its non-Latin letters', () => {
    const imagePath = `"${exe}" "${cyrillicRoot}" "${node}" "C:\\Users\\Пользователь\\AppData\\Local\\even-keel"`
    expect(serviceRootOf(imagePath)).toBe(cyrillicRoot)
  })

  it('reads a checkout, which has no data folder', () => {
    expect(serviceRootOf(`"D:\\even-keel\\service\\bin\\EvenKeelService.exe" "D:\\even-keel" "${node}"`)).toBe('D:\\even-keel')
  })

  it('is null for a command line install.ps1 did not write', () => {
    expect(serviceRootOf('C:\\Windows\\System32\\svchost.exe -k netsvcs')).toBeNull()
    expect(serviceRootOf(`"${exe}"`)).toBeNull()
    expect(serviceRootOf('')).toBeNull()
  })

  it('finds the root in the ImagePath of a reg export with a Cyrillic user folder', () => {
    const imagePath = `"${exe}" "${cyrillicRoot}" "${node}"`
    const value = exportedValueOf(exported(imagePath), 'ImagePath')
    expect(value).toEqual({ expand: true, value: imagePath })
    expect(serviceRootOf(value!.value)).toBe(cyrillicRoot)
  })
})
