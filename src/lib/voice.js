export const MAX_VOICE_SECONDS = 300
export const MAX_VOICE_BYTES = 8 * 1024 * 1024
export const VOICE_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/ogg']

export function recordingMime(Recorder) {
  return VOICE_MIME_TYPES.find((mime) => Recorder?.isTypeSupported?.(mime)) || ''
}
export function voiceMime(type = '') { return type.split(';')[0].trim().toLowerCase() }
export function validateVoice(file, duration) {
  if (!['audio/webm', 'audio/mp4', 'audio/ogg'].includes(voiceMime(file?.type))) throw new Error('This browser cannot record a supported voice-note format.')
  if (!file.size) throw new Error('The recording is empty. Please try again.')
  if (file.size > MAX_VOICE_BYTES) throw new Error('Voice notes must be smaller than 8 MB. Record a shorter note.')
  if (!Number.isFinite(duration) || duration < 0.5 || duration > MAX_VOICE_SECONDS) throw new Error('Record a voice note between half a second and 5 minutes long.')
}
export function formatVoiceTime(seconds = 0) {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}
export function voiceExpired(voice, now = Date.now()) {
  return !voice || voice.state !== 'ready' || !voice.expires_at || new Date(voice.expires_at).getTime() <= now
}
export function microphoneError(error) {
  if (['NotAllowedError', 'SecurityError'].includes(error?.name)) return 'Microphone access was blocked. Allow the microphone in your browser settings and try again.'
  if (error?.name === 'NotFoundError') return 'No microphone was found. Connect a microphone and try again.'
  if (error?.name === 'NotReadableError') return 'Your microphone is unavailable. Close other apps using it and try again.'
  return error?.message || 'Could not record a voice note. Please try again.'
}
