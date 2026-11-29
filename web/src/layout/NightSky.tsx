import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n/index.js'
import { startSky, type Spot } from './skyDrawing.js'
import './nightSky.css'

/** How long the sky stays drawn after the mode goes off: the length of its fade (`--motion-night`). */
const FADE_MS = 800

/** Whether the sky is drawn: at once when the mode comes on, until its fade is over when it goes off. */
export function useNightDrawn(on: boolean): boolean {
  const [drawn, setDrawn] = useState(on)
  useEffect(() => {
    if (on) {
      setDrawn(true)
      return
    }
    const timer = setTimeout(() => setDrawn(false), FADE_MS)
    return () => clearTimeout(timer)
  }, [on])
  return on || drawn
}

/** The night sky behind the header while unattended mode is on (BTN-1883); the moon's tip names the mode. */
export function NightSky() {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [moon, setMoon] = useState<Spot | null>(null)

  useEffect(() => {
    const header = rootRef.current?.parentElement
    const canvas = canvasRef.current
    if (header == null || canvas === null) return
    return startSky(canvas, header, (spot) => setMoon((last) => (last?.x === spot?.x && last?.y === spot?.y ? last : spot)))
  }, [])

  return (
    <>
      <div className="night-sky" ref={rootRef} aria-hidden="true">
        <div className="night-sky__ground" />
        <canvas className="night-sky__canvas" ref={canvasRef} />
        <div className="night-sky__horizon" />
      </div>
      {moon !== null && (
        <span className="night-moon" role="img" aria-label={t.status.unattendedOn} title={t.status.unattendedOn} style={{ left: moon.x, top: moon.y }} />
      )}
    </>
  )
}
