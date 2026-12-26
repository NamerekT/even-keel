import { useRef } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { longestRun, momentsOf, type Scene } from '../ui/memes.js'
import { harborOf } from './memeSet.js'
import { Voyage } from './Voyage.js'

/** Holds the side column while no panel is open, so the chain keeps its width. */
export function IdlePanel({ state, project, scene }: { state: EvenKeelState; project: string; scene: Scene }) {
  const room = useRef<HTMLElement>(null)
  const moments = momentsOf(scene)
  const read = () => ({ projects: [{ label: null, moments, runs: longestRun(scene.blocks) }], harbor: harborOf(state) })
  return (
    <aside className="idle" ref={room}>
      <div className="idle__scene">
        <Voyage room={room} project={project} read={read} cue={moments.join()} />
      </div>
    </aside>
  )
}
