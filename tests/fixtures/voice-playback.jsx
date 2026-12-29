import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import VoicePlayer from '../../src/components/VoicePlayer'
import { downloadVoice } from '../../src/services/voice'
import '../../src/index.css'

export default function Harness() {
  const [visible, setVisible] = useState(true), [tick, setTick] = useState(0), [second, setSecond] = useState(false)
  return <div style={{ padding: 24 }}>
    <button onClick={() => setVisible(!visible)}>Toggle player</button>
    <button onClick={() => setTick(tick + 1)}>Rerender {tick}</button>
    <button onClick={() => setSecond(!second)}>Toggle second player</button>
    {visible && <VoicePlayer duration={8} load={() => downloadVoice('test/received-note.webm')} label="Received voice note" />}
    {second && <VoicePlayer duration={8} load={() => downloadVoice('test/second-note.webm')} label="Second voice note" />}
  </div>
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness /></StrictMode>)
