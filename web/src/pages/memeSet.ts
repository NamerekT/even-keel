import type { EvenKeelState } from '../../../src/state.js'
import { backlogTasks, chainBlocks, chainStatus, openQuestions, projectLabel } from '../state.js'
import { type HarborMeme, harborMemes, longestRun, type MemeSet, momentsOf } from '../ui/memes.js'

/** The lines about all the projects together. */
export function harborOf(state: EvenKeelState): HarborMeme[] {
  return harborMemes({
    projects: state.projects,
    labels: state.projectLabels,
    launches: state.launches,
    questions: openQuestions(state.tasks),
    fiveHour: state.limits?.fiveHour?.usedPercentage ?? null,
  })
}

/**
 * The set with no project picked: what is true of each of `projects`, named by its label. It goes through every chain,
 * so it is read when a line is drawn, not on each state event.
 */
export function memeSet(state: EvenKeelState, projects: readonly string[], monthCost: (project: string) => number | null): MemeSet {
  return {
    harbor: harborOf(state),
    projects: projects.map((project) => {
      const order = state.chain.projects[project]
      const blocks = chainBlocks(state, project)
      const scene = {
        loaded: order !== undefined && order.error === null,
        blocks,
        backlog: backlogTasks(state, project).length,
        status: chainStatus(state.chain, project),
        unattended: state.unattended,
        monthCost: monthCost(project),
      }
      return { label: projectLabel(state, project), moments: momentsOf(scene), runs: longestRun(blocks) }
    }),
  }
}
