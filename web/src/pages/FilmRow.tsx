import { useEffect, useState } from 'react'
import { formatClock } from '../format.js'
import { t } from '../i18n/index.js'
import { PauseIcon, SoundIcon, StartIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'

/** A place past the end of any video: going there, the browser finds how long a recording is that does not tell it. */
const FAR = 1e9
/** What `firstFrame` asks for. */
const FIRST = 0.001

/** Where each video was left, by its `ref`: another tab on view takes the video off the page. */
const places = new Map<string, number>()

export function togglePlay(video: HTMLVideoElement): void {
  // Refused only when it cannot play at all, and then its own `error` says so.
  if (video.paused) video.play().catch(() => {})
  else video.pause()
}

export function shiftFilm(video: HTMLVideoElement, seconds: number): void {
  if (Number.isFinite(video.duration)) video.currentTime = Math.min(Math.max(video.currentTime + seconds, 0), video.duration)
}

/** Stops the video at a moment; one that is not loaded will stand there. */
export function stopFilmAt(id: string, video: HTMLVideoElement | null, seconds: number): void {
  places.set(id, seconds)
  if (video === null || video.readyState === 0) return
  video.pause()
  video.currentTime = seconds
}

interface Film {
  playing: boolean
  at: number
  /** Seconds; 0 — not known yet. */
  length: number
  muted: boolean
}

const NONE: Film = { playing: false, at: 0, length: 0, muted: false }

/** The controls of a video in a row under its frame (BTN-2387): nothing of ours lies over the frame. */
export function FilmRow({ id, video, off }: { id: string; video: HTMLVideoElement | null; off: boolean }) {
  const [film, setFilm] = useState(NONE)
  const words = t.session.chat.beside.media

  useEffect(() => {
    if (video === null) return
    const listening = new AbortController()
    // The length may be told first, at the video's start: that is not where it was left.
    let started = false
    let measuring = false
    const back = () => {
      video.currentTime = places.get(id) ?? FIRST
    }
    const start = () => {
      started = true
      measuring = video.duration === Infinity
      if (measuring) video.currentTime = FAR
      else if (places.has(id)) back()
      if (!measuring) tell()
    }
    const tell = (event?: Event) => {
      if (!started) return
      if (measuring) {
        if (video.duration === Infinity && event?.type !== 'seeked') return
        measuring = false
        back()
      }
      if (video.readyState > 0 || event !== undefined) places.set(id, video.currentTime)
      setFilm({ playing: !video.paused && !video.ended, at: video.currentTime, length: Number.isFinite(video.duration) ? video.duration : 0, muted: video.muted })
    }
    video.addEventListener('loadedmetadata', start, { signal: listening.signal })
    for (const type of ['play', 'pause', 'ended', 'timeupdate', 'seeked', 'durationchange', 'volumechange']) video.addEventListener(type, tell, { signal: listening.signal })
    if (video.readyState > 0) start()
    return () => {
      listening.abort()
      setFilm(NONE)
    }
  }, [video, id])

  // `timeupdate` comes four times a second: too rare for a handle that moves.
  useEffect(() => {
    if (video === null || !film.playing) return
    let frame = requestAnimationFrame(function step() {
      setFilm((now) => ({ ...now, at: video.currentTime }))
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [video, film.playing])

  const play = film.playing ? words.pause : words.play
  const sound = film.muted ? words.unmute : words.mute
  const clock = (seconds: number) => formatClock(seconds * 1000)
  return (
    <div className="film">
      <Tipped inline acts align="start" tip={play}>
        <button type="button" className="icon-button live-tools__button" aria-label={play} aria-disabled={off || undefined} onClick={() => !off && video !== null && togglePlay(video)}>
          {film.playing ? <PauseIcon /> : <StartIcon />}
        </button>
      </Tipped>
      <input
        type="range"
        className="film__range"
        aria-label={words.position}
        aria-valuetext={clock(film.at)}
        min={0}
        max={film.length || 1}
        step={0.1}
        value={Math.min(film.at, film.length || 1)}
        disabled={off || film.length === 0}
        onChange={(event) => {
          if (video === null) return
          const at = Number(event.currentTarget.value)
          video.currentTime = at
          setFilm((now) => ({ ...now, at }))
        }}
      />
      <span className="film__time">{`${clock(film.at)} / ${clock(film.length)}`}</span>
      <Tipped inline acts tip={sound}>
        <button
          type="button"
          className="icon-button live-tools__button"
          aria-label={sound}
          aria-disabled={off || undefined}
          onClick={() => {
            if (!off && video !== null) video.muted = !video.muted
          }}
        >
          <SoundIcon off={film.muted} />
        </button>
      </Tipped>
    </div>
  )
}
