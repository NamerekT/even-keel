import { describe, expect, it } from 'vitest'
import { classSelectors, sharedSheetOverrides } from './sheetOrderRules.js'

describe('classSelectors', () => {
  it('reads selectors of plain blocks and of blocks inside an at-rule, without at-rule heads, keyframe steps or comments', () => {
    const css = [
      '/* .gone { } */',
      '.a, .b > .c {',
      '  color: red;',
      '}',
      '@media (max-width: 900px) {',
      '  .a {',
      '    color: blue;',
      '  }',
      '}',
      '@keyframes spin {',
      '  0% { opacity: 0; }',
      '  to { opacity: 1; }',
      '}',
    ].join('\n')
    expect([...classSelectors(css)].sort()).toEqual(['.a', '.b > .c'])
  })
})

describe('sharedSheetOverrides', () => {
  const sheets = {
    'stats/overview.css': '.body { display: grid; }\n.own { color: red; }',
    'stats/stats.css': "@import './overview.css';\n@media (max-width: 900px) {\n  .body { display: block; }\n}",
  }

  it('names the selectors an importer restyles in a sheet that a module imports too', () => {
    const modules = { 'pages/Backlog.tsx': "import '../stats/overview.css'" }
    expect(sharedSheetOverrides(sheets, modules)).toEqual([{ importer: 'stats/stats.css', imported: 'stats/overview.css', selectors: ['.body'] }])
  })

  it('lets an importer restyle a sheet that only it pulls in: the build inlines that sheet once, before the override', () => {
    expect(sharedSheetOverrides(sheets, { 'stats/Page.tsx': "import './stats.css'" })).toEqual([])
  })

  it('passes a shared sheet whose importer styles other selectors only', () => {
    const own = { ...sheets, 'stats/stats.css': "@import './overview.css';\n.section { gap: 4px; }" }
    expect(sharedSheetOverrides(own, { 'pages/Backlog.tsx': "import '../stats/overview.css'" })).toEqual([])
  })
})
