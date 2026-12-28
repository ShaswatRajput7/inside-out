import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Mic, Square, Trash2 } from 'lucide-react'
import { MAX_VOICE_BYTES, MAX_VOICE_SECONDS, formatVoiceTime, microphoneError, recordingMime, validateVoice } from '../lib/voice'

export default function VoiceRecorder({ onRecorded, onCancel, onError }) {
  const [status, setStatus] = useState('requesting'), [elapsed, setElapsed] = useState(0)
  const recorder = useRef(null)
  const stop = useRef(null)
  const callbacks = useRef({ onRecorded, onError })
  callbacks.current = { onRecorded, onError }
  useEffect(() => {
    let active = true, stream, timer, started = 0, ended = 0, ending = false, failed = false
    const chunks = []
    let bytes = 0
    const stopTracks = () => stream?.getTracks().forEach((track) => track.stop())
    const finish = () => {
      if (ending || !recorder.current || recorder.current.state === 'inactive') return
      ending = true; ended = performance.now(); clearInterval(timer)
      if (active) setStatus('finishing')
      recorder.current.stop()
      stopTracks()
    }
    stop.current = finish
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Voice recording is unavailable here. Open this chat over HTTPS in a browser that supports microphone recording.')
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
        if (!active) { stopTracks(); return }
        const mime = recordingMime(MediaRecorder)
        const capture = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 64000 })
        recorder.current = capture
        capture.ondataavailable = ({ data }) => {
          if (!active || failed || !data.size) return
          bytes += data.size
          if (bytes > MAX_VOICE_BYTES) { failed = true; finish(); callbacks.current.onError('Voice notes must be smaller than 8 MB. Record a shorter note.'); return }
          chunks.push(data)
        }
        capture.onerror = () => { failed = true; finish(); if (active) callbacks.current.onError('Recording was interrupted. Please try again.') }
        capture.onstop = () => {
          clearInterval(timer); stopTracks()
          if (!active || failed) return
          try {
            const duration = Math.min(((ended || performance.now()) - started) / 1000, MAX_VOICE_SECONDS)
            const file = new Blob(chunks, { type: capture.mimeType || chunks[0]?.type || mime })
            validateVoice(file, duration)
            callbacks.current.onRecorded({ kind: 'voice', file, mime: file.type.split(';')[0], duration })
          } catch (error) { callbacks.current.onError(microphoneError(error)) }
        }
        started = performance.now()
        capture.start(250)
        setStatus('recording')
        timer = setInterval(() => {
          const seconds = (performance.now() - started) / 1000
          setElapsed(Math.min(seconds, MAX_VOICE_SECONDS))
          if (seconds >= MAX_VOICE_SECONDS) finish()
        }, 200)
        // Preserve a preview if the phone locks or the user switches apps.
        stream.getAudioTracks().forEach((track) => track.addEventListener('ended', finish))
      } catch (error) { stopTracks(); if (active) callbacks.current.onError(microphoneError(error)) }
    }
    const hidden = () => { if (document.hidden) finish() }
    document.addEventListener('visibilitychange', hidden)
    void start()
    return () => {
      active = false; clearInterval(timer)
      document.removeEventListener('visibilitychange', hidden)
      if (recorder.current?.state !== 'inactive') recorder.current?.stop()
      recorder.current = null; stop.current = null; stopTracks()
    }
  }, [])
  return <div className="voice-recorder" aria-label="Voice note recorder">
    <button type="button" className="icon-button danger" aria-label="Cancel voice recording" onClick={onCancel}><Trash2 size={19} /></button>
    <div className="voice-recording-status" role="status">
      {status === 'requesting' ? <LoaderCircle size={18} className="spin" /> : <Mic size={18} className="recording-mic" />}
      <span>{status === 'requesting' ? 'Waiting for microphone…' : status === 'finishing' ? 'Preparing voice note…' : 'Recording'}</span>
      {status === 'recording' && <time aria-label="Recording duration">{formatVoiceTime(elapsed)}</time>}
    </div>
    <button type="button" className="send-button" aria-label="Stop recording and preview" disabled={status !== 'recording'} onClick={() => stop.current?.()}><Square size={17} fill="currentColor" /></button>
  </div>
}
