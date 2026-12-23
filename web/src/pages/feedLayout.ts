/** Calls `done` two frames from now: the first lays the change out whole, by the second its sizes are recorded (BTN-1935). */
export function afterLayout(done: () => void): () => void {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(done)
  })
  return () => cancelAnimationFrame(frame)
}
