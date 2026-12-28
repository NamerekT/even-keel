/** The mock the test builds, and the one to start from: a settings page with a list, a failure and two fields. */
import { useState } from 'react'
import { Field, Section, SwitchField } from '../src/pages/settingsParts.js'
import { Band, Card, EmptyState, Fact, FactList, PageHead } from '../src/ui/blocks.js'
import { Select } from '../src/ui/Select.js'
import { COUNT, mock, times } from './kit.js'

const SHOWN = 8
const LONG = 'A copy with a very long name that somebody typed by hand before a big move to the other server'

function Backups({ count, long, failed }: { count: number; long: boolean; failed: boolean }) {
  const [nightly, setNightly] = useState(true)
  const [keep, setKeep] = useState('7')
  return (
    <main className="content page">
      <PageHead title="Backups" actions={<button type="button" className="button button--primary">Back up now</button>} />
      {failed && <Band tone="error" action={<button type="button" className="button">Try again</button>}>The last copy failed: the disk is full</Band>}
      <Card title="Copies" beside={<span className="badge">{count}</span>}>
        {count === 0 && <EmptyState>No copies yet</EmptyState>}
        <FactList>
          {times(Math.min(count, SHOWN), (index) => <Fact key={index} label={`${long ? LONG : 'Copy'} ${index + 1}`}>1.2 GB</Fact>)}
        </FactList>
        {count > SHOWN && <button type="button" className="button">{count - SHOWN} earlier</button>}
      </Card>
      <Section title="Schedule">
        <SwitchField className="settings__field" label="Every night" hint="At 03:00 of the server's time" checked={nightly} onChange={setNightly} />
        <Field
          className="settings__field"
          label="Keep"
          width="select"
          control={<Select label="Keep" className="settings__text" value={keep} onChange={setKeep} options={[{ value: '7', label: '7 copies' }, { value: '30', label: '30 copies' }]} />}
        />
        <a href="https://example.com/copies">How copies work</a>
      </Section>
    </main>
  )
}

mock({ copies: ['usual', 'none', 'one', 'many'], names: ['ordinary', 'long'], state: ['ready', 'failed'] }, ({ copies, names, state }) => (
  <Backups count={COUNT[copies]} long={names === 'long'} failed={state === 'failed'} />
))
