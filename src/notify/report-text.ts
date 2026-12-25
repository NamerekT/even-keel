import type { Language } from '../language.js'
import type { ReportTold } from '../notice/en-notify.js'
import { reportLabel } from '../reports/label.js'
import type { NotifyEvent } from './classify.js'

const RU = new Intl.PluralRules('ru')
const inProjects = (count: number) => `${count} ${RU.select(count) === 'one' ? 'проекте' : 'проектах'}`

const WORDS = {
  en: {
    title: (project: string, period: string) => `${project}: report for ${period}`,
    several: (period: string) => `Reports for ${period} are ready`,
    none: 'No task was finished',
    done: (count: number, projects: number) => `${count} done${projects === 1 ? '' : ` in ${projects} projects`}`,
    waits: (count: number) => `${count} ${count === 1 ? 'waits' : 'wait'} for you`,
  },
  ru: {
    title: (project: string, period: string) => `${project}: отчёт за ${period}`,
    several: (period: string) => `Готовы отчёты за ${period}`,
    none: 'Ни одной сделанной задачи',
    done: (count: number, projects: number) => `Сделано ${count}${projects === 1 ? '' : ` в ${inProjects(projects)}`}`,
    waits: (count: number) => `ждёт тебя ${count}`,
  },
} satisfies Record<Language, unknown>

/** The message of the reports that came at once (BTN-2430): of one project by its name, of several by their number. */
export function reportText(event: NotifyEvent, language: Language, project: string): { title: string; body: string } {
  const told = event.notice.params as unknown as ReportTold
  const words = WORDS[language]
  const period = reportLabel(told, language)
  const projects = told.reports.length
  const parts = [told.done === 0 ? words.none : words.done(told.done, projects), ...(told.waits === null || told.waits === 0 ? [] : [words.waits(told.waits)])]
  return { title: projects === 1 ? words.title(project, period) : words.several(period), body: `${parts.join(', ')}.` }
}
