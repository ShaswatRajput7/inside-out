import { Mic, MicOff } from 'lucide-react'
import { voiceExpired } from '../lib/voice'
import { downloadVoice } from '../services/voice'
import VoicePlayer from './VoicePlayer'

export default function VoiceMessage({ message, now, hidden = false }) {
  if (voiceExpired(message.voice, now)) return <div className="voice-placeholder"><MicOff size={17} /><span>This voice note is no longer available.</span></div>
  if (hidden) return <div className="voice-placeholder"><Mic size={17} /><span>Voice note · hold to reveal</span></div>
  return <VoicePlayer duration={message.voice.duration_ms / 1000} load={() => downloadVoice(message.voice.storage_path)} />
}
