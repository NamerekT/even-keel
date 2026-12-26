import type { ReactNode } from 'react'
import { phraseOf } from '../../../src/dictation/clean.js'
import { MAX_WORD, WORDS } from '../../../src/dictation/words.js'
import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import type { Value } from './settingsDraft.js'
import { FieldHead, FieldNote, Section, SwitchField, type Marks } from './settingsParts.js'
import { linesText } from './settingsRows.js'
import { useTableDraft } from './settingsTableDraft.js'
import { RowsTable } from './settingsTable.js'
import { TagList } from './TagList.js'
import { sameTag, tagsOf } from './tagRows.js'

/** The replacements as the draft holds them: the rows of the table. */
export const fixRowsOf = (text: string): [string, string][] => JSON.parse(text) as [string, string][]

interface Props {
  /** Nobody but the browser listens now: these settings do not reach it. */
  idle: boolean
  words: string
  fixes: string
  fillers: boolean
  marks: Marks
  errorOf: (field: string) => Notice | null
  edit: (key: string, value: Value) => void
}

/** Settings → Dictation, "Words and corrections" (BTN-2565): a part of the shared settings' draft, saved by its bar. */
export function DictationWords({ idle, words, fixes, fillers, marks, errorOf, edit }: Props): ReactNode {
  const texts = t.dictation.words
  const store = useTableDraft()
  const own = tagsOf(words)
  const rows = fixRowsOf(fixes)
  // The one being typed warns too: before it is added is the time to think again.
  const typed = store?.draft.adding?.dictationFixes?.cells[0] ?? ''
  const heard = [...rows.map(([from]) => from), typed].filter((each) => each.trim() !== '')
  const clash = heard.find((each) => [...own, ...WORDS].some((word) => sameTag(word, each)))
  const repeat = typed.trim() !== '' && rows.some(([from]) => phraseOf(from) === phraseOf(typed))
  return (
    <Section title={texts.title} hint={texts.hint}>
      {idle && <p className="dictation-settings__off">{texts.idle}</p>}
      <SwitchField className={marks.box('dictationFillers')} label={texts.fillers} hint={texts.fillersHint} checked={fillers} mark={marks.note('dictationFillers')} onChange={(on) => edit('dictationFillers', on)} />
      <div className={marks.box('dictationWords')}>
        <FieldHead label={texts.own} hint={texts.ownHint(WORDS.join(', '))} count={own.length} mark={marks.note('dictationWords')} />
        <TagList
          field="dictationWords"
          label={texts.own}
          value={words}
          add={texts.ownAdd}
          empty={texts.ownEmpty}
          builtin={{ values: WORDS, already: texts.builtIn }}
          invalid={errorOf('dictationWords') !== null || own.some((word) => word.length > MAX_WORD)}
          onChange={(value) => edit('dictationWords', linesText(tagsOf(value)))}
        />
        <FieldNote error={errorOf('dictationWords')} />
      </div>
      <div className={marks.box('dictationFixes')}>
        <FieldHead label={texts.fixes} hint={texts.fixesHint} count={rows.length} mark={marks.note('dictationFixes', (value) => fixRowsOf(value as string).map((row) => row.join(' → ')).join(', ') || t.settings.empty)} />
        <RowsTable
          field="dictationFixes"
          label={texts.fixes}
          columns={[
            { title: texts.heard, placeholder: 'OpenCart' },
            { title: texts.write, placeholder: 'OpenCode' },
          ]}
          rows={rows}
          empty={t.shared.none}
          fold={texts.rest}
          keyOf={phraseOf}
          onChange={(next) => edit('dictationFixes', JSON.stringify(next))}
        />
        {repeat ? (
          <span className="settings__error" role="alert">{texts.repeat}</span>
        ) : (
          clash !== undefined && <p className="dictation-settings__clash">{own.some((word) => sameTag(word, clash)) ? texts.clashOwn(clash) : texts.clashBuiltIn(clash)}</p>
        )}
        <FieldNote error={errorOf('dictationFixes')} />
      </div>
    </Section>
  )
}
