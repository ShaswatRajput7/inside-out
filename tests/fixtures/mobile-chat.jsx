import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ChatWindow from '../../src/components/ChatWindow'
import '../../src/index.css'

const members = [
  { user_id: 'alice', profile: { display_name: 'Alice', username: 'alice' } },
  { user_id: 'bob', profile: { display_name: 'A very long conversation name that should never push the options off screen', username: 'bob' } },
]
export default function Harness() {
  const [shadow, setShadow] = useState(false), [group, setGroup] = useState(false), [notice, setNotice] = useState('')
  return <div className="app-shell">
    <div style={{ position: 'fixed', top: 85, left: 0, zIndex: 5 }}>
      <button onClick={() => setGroup(!group)}>Switch conversation type</button><output>{notice}</output>
    </div>
    <ChatWindow key={String(group)} conversation={{ id: '10000000-0000-0000-0000-000000000001', type: group ? 'group' : 'direct', name: 'A long group name that should also fit on a phone', members }} userId="alice" shadow={shadow} onToggleShadow={() => setShadow(!shadow)} onMenu={() => setNotice('Conversations opened')} onMembers={() => setNotice('Members opened')} onRead={() => true} sendTyping={() => {}} onlineUsers={['bob']} onCleared={() => setNotice('Cleared')} />
  </div>
}
createRoot(document.getElementById('root')).render(<StrictMode><Harness /></StrictMode>)
