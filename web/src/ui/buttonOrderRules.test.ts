import { describe, expect, it } from 'vitest'
import { buttonOrderScanned, buttonOrderSpots } from './buttonOrderRules.js'

const lines = (source: string) => buttonOrderSpots('pages/A.tsx', source).map((spot) => spot.line)

describe('buttonOrderSpots', () => {
  it('finds a primary button standing before a secondary one of its row', () => {
    const source = [
      'const a = <footer>',
      '  <button type="button" className="button button--primary">Save</button>',
      '  <button type="button" className="button">Cancel</button>',
      '</footer>',
      'const b = <div>',
      '  <CliButton action="install" primary />',
      '  <CliButton action="again" />',
      '</div>',
      'const c = <>',
      '  {ok && <button className={`button button--small${on ? " button--primary" : ""}`}>Add</button>}',
      '  {open ? <button className="button">Close</button> : null}',
      '</>',
    ].join('\n')
    expect(lines(source)).toEqual([2, 6, 10])
  })
  it('lets the primary stand last, and a primary: {false} count as secondary', () => {
    const source = [
      'const a = <footer>',
      '  <span className="add-package__spacer" />',
      '  <button type="button" className="button">Cancel</button>',
      '  <button type="button" className="button button--primary">Save</button>',
      '</footer>',
      'const b = <div>',
      '  <InstallButton primary={false} />',
      '  <CliButton action="again" />',
      '  <CliButton action="install" primary={here} />',
      '</div>',
    ].join('\n')
    expect(lines(source)).toEqual([])
  })
  it('leaves alone buttons that are no row, links and close icons', () => {
    const source = [
      'const a = <Card>',
      '  <button className="button button--primary sign-in__wide">Passkey</button>',
      '  <p>Or ask for an invitation</p>',
      '  <button className="button sign-in__wide">Scan</button>',
      '</Card>',
      'const b = <header>',
      '  <button className="button button--primary">Go</button>',
      '  <button className="link-button">Issue again</button>',
      '  <button className="panel__close"><CloseIcon /></button>',
      '</header>',
      'const c = <div>{actions.map((each) => <CliButton key={each} action={each} primary={each === first} />)}</div>',
    ].join('\n')
    expect(lines(source)).toEqual([])
  })
})

describe('buttonOrderScanned', () => {
  it('reads page code only', () => {
    expect(buttonOrderScanned('pages/A.tsx')).toBe(true)
    expect(buttonOrderScanned('pages/A.test.tsx')).toBe(false)
    expect(buttonOrderScanned('live/fakeState.tsx')).toBe(false)
    expect(buttonOrderScanned('ui/a.ts')).toBe(false)
  })
})
