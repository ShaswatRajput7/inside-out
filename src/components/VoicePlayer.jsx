import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Pause, Play } from 'lucide-react'
import { formatVoiceTime } from '../lib/voice'

export default function VoicePlayer({ src, load, duration, label = 'Voice note' }) {
  const audio = useRef(null), objectUrl = useRef(''), active = useRef(false), seeking = useRef(false)
  const [url, setUrl] = useState(src || ''), [playing, setPlaying] = useState(false), [loading, setLoading] = useState(false)
  const [current, setCurrent] = useState(0), [speed, setSpeed] = useState(1), [error, setError] = useState('')
  useEffect(() => {
    active.current = true
    const element = audio.current
    const pause = (event) => { if (event.type === 'visibilitychange' ? document.hidden : event.detail !== element) element?.pause() }
    document.addEventListener('voice-note-play', pause)
    document.addEventListener('visibilitychange', pause)
    return () => {
      active.current = false; element?.pause()
      document.removeEventListener('voice-note-play', pause)
      document.removeEventListener('visibilitychange', pause)
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    }
  }, [])
  async function toggle() {
    if (loading) return
    if (playing) { audio.current.pause(); return }
    setLoading(true); setError('')
    try {
      if (!audio.current.src) {
        const blob = await load()
        if (!active.current) return
        objectUrl.current = URL.createObjectURL(blob)
        setUrl(objectUrl.current)
        audio.current.src = objectUrl.current
      }
      if (!active.current || document.hidden) return
      audio.current.playbackRate = speed
      await audio.current.play()
    } catch { if (active.current) setError('Could not play this voice note. Try again.') }
    finally { if (active.current) setLoading(false) }
  }
  return <div className="voice-player-wrap">
    <div className="voice-player" role="group" aria-label={label}>
      <audio ref={audio} src={url || undefined} preload="metadata" onPlay={() => { setPlaying(true); document.dispatchEvent(new CustomEvent('voice-note-play', { detail: audio.current })) }} onPause={() => setPlaying(false)} onTimeUpdate={() => { if (!seeking.current) setCurrent(audio.current.currentTime) }} onEnded={() => { setPlaying(false); setCurrent(0); audio.current.currentTime = 0 }} onError={() => { setLoading(false); setPlaying(false); setError('Could not play this voice note. Try again.') }} />
      <button type="button" className="voice-play-button" aria-label={playing ? 'Pause voice note' : 'Play voice note'} onClick={toggle} disabled={loading}>{loading ? <LoaderCircle size={18} className="spin" /> : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
      <div className="voice-track">
        <input type="range" aria-label="Seek voice note" min="0" max={duration} step="0.1" value={Math.min(current, duration)} disabled={!url} onChange={(event) => { const time = Number(event.target.value); seeking.current = true; audio.current.currentTime = time; setCurrent(time); seeking.current = false }} />
        <span className="voice-time">{formatVoiceTime(current)} / {formatVoiceTime(duration)}</span>
      </div>
      <button type="button" className="voice-speed" aria-label={`Playback speed ${speed} times. Change playback speed`} onClick={() => { const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1; setSpeed(next); audio.current.playbackRate = next }}>{speed}×</button>
    </div>
    {error && <p className="voice-error" role="alert">{error}</p>}
  </div>
}
