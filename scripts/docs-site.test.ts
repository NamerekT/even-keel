import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { guideUrl } from '../src/docs-site.ts'
import { anchorsOf } from './docs-links.ts'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')

const sources = ['src', join('web', 'src')]
  .flatMap((folder) => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).map((name) => join(root, folder, name)))
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({ file: relative(root, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }))

const calls = sources
  .filter(({ file }) => file !== 'src/docs-site.ts')
  .flatMap(({ file, text }) => [...text.matchAll(/\bguideUrl\(([^)]*)\)/g)].map((match) => ({ file, args: match[1]! })))

describe('links of the product to the documentation site', () => {
  it('builds the address of a section', () => {
    expect(guideUrl('updating', 'by-hand')).toBe('https://even-keel-site.boreray-balance.ts.net/docs/updating/#by-hand')
  })

  it('every link names a page of the guide and a heading in it', () => {
    const broken = calls.flatMap(({ file, args }) => {
      const [, page, heading] = /^'([^']+)', '([^']+)'$/.exec(args) ?? []
      if (page === undefined || heading === undefined) return [`${file}: guideUrl(${args}) (not two literals)`]
      const path = join(root, 'docs', 'guide', `${page}.md`)
      if (!existsSync(path)) return [`${file}: ${page} (no file)`]
      return anchorsOf(readFileSync(path, 'utf8')).has(heading) ? [] : [`${file}: ${page}#${heading} (no heading)`]
    })
    expect(calls.length).toBeGreaterThan(0)
    expect(broken).toEqual([])
  })

  it('no link leads to the guide on GitHub', () => {
    const onGitHub = ['/blob/main/docs/', '/deploy/badge/README']
    expect(sources.filter(({ text }) => onGitHub.some((part) => text.includes(part))).map(({ file }) => file)).toEqual([])
  })
})
