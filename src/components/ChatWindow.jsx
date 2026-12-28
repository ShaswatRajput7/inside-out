import { useEffect, useMemo, useState } from 'react'
import { Menu, Users, Palette, Sparkles, EyeOff, Trash2 } from 'lucide-react'
import { useMessages } from '../hooks/useMessages'
import { conversationTitle } from '../lib/chat'
import { Avatar, ErrorNotice } from './Shared'
import MessageList from './MessageList'
import MessageInput from './MessageInput'
import { useConversationTheme } from '../hooks/useConversationTheme'
import { useThemeImage } from '../hooks/useThemeImage'
import ChatBackground from './ChatBackground'
import ThemePickerModal from './ThemePickerModal'
import { useConversationMagic } from '../hooks/useConversationMagic'
import MagicAtmosphere from './MagicAtmosphere'
import MagicPickerModal from './MagicPickerModal'
import Modal from './Modal'
import { clearConversation } from '../services/chatService'
import { errorMessage } from '../lib/chat'
import { findMagicEffect } from '../lib/magic'
import ActionMenu from './ActionMenu'

export default function ChatWindow({ conversation, userId, onMenu, onMembers, onRead, sendTyping, typingUsers = {}, onlineUsers = [], shadow, onToggleShadow, onCleared }) {
  const [clearing, setClearing] = useState(false), [clearOpen, setClearOpen] = useState(false), [clearError, setClearError] = useState('')
  async function clear() {
    setClearing(true); setClearError('')
    try { const cutoff = await clearConversation(conversation.id); await onCleared(cutoff); setClearOpen(false) }
    catch (error) { setClearError(errorMessage(error)) }
    finally { setClearing(false) }
  }
  const direct = conversation.type === 'direct'
  const magic = useConversationMagic(conversation.id, direct)
  const chat = useMessages(conversation.id, userId, direct ? magic.refresh : undefined)
  const appearance = useConversationTheme(conversation.id, userId)
  const background = useThemeImage(appearance.theme)
  const [themePickerOpen, setThemePickerOpen] = useState(false)
  const [magicPickerOpen, setMagicPickerOpen] = useState(false), [magicNotice, setMagicNotice] = useState('')
  useEffect(() => { if (!magicNotice) return; const timer = setTimeout(() => setMagicNotice(''), 4000); return () => clearTimeout(timer) }, [magicNotice])
  async function applyMagic(effect, seconds) { await magic.apply(effect, seconds); setMagicNotice(`${findMagicEffect(effect).name} is here. Enjoy your little world.`) }
  async function removeMagic() { await magic.apply(null); setMagicNotice('Magic removed. Back to your familiar space.') }
  const title = conversationTitle(conversation, userId)
  const typingNames = useMemo(() => conversation.members.filter((member) => member.user_id !== userId && typingUsers[member.user_id] > Date.now()).map((member) => member.profile?.display_name || 'Someone'), [conversation.members, typingUsers, userId])
  return <main className="chat-window">
    <header className="chat-header">
      <button className="icon-button mobile-menu" onClick={onMenu} aria-label="Open conversations"><Menu size={21} /></button>
      <Avatar name={title} group={conversation.type === 'group'} small />
      <div className="chat-heading">
        <h1 title={title}>{title}</h1>
        <span>{conversation.type === 'group' ? `${conversation.members.length} members · ${onlineUsers.length} online` : onlineUsers.some((id) => id !== userId) ? 'Online' : 'Offline · Direct conversation'}</span>
        {magic.active && <button className="magic-active-label" onClick={() => setMagicPickerOpen(true)}><Sparkles size={11} /><span>{magic.effect.name} · {magic.remaining}</span></button>}
      </div>
      <div className={`connection-status ${chat.connection === 'connected' ? '' : 'disconnected'}`} role="status" aria-label={`Message connection: ${chat.connection}`} title="Message connection status">
        <span className="status-dot" />{chat.connection === 'connected' ? 'Connected' : chat.connection === 'offline' ? 'Offline' : 'Reconnecting…'}
      </div>
      {shadow && <span className="shadow-status" title="Shadow Mode is on" aria-label="Shadow Mode is on"><EyeOff size={15} /></span>}
      <ActionMenu label="Conversation options" items={[
        { label: 'Shadow Mode', icon: EyeOff, checked: Boolean(shadow), onSelect: onToggleShadow },
        { label: 'Change theme', icon: Palette, disabled: appearance.loading, onSelect: () => setThemePickerOpen(true) },
        direct && { label: 'Chat Magic', icon: Sparkles, disabled: magic.loading, onSelect: () => setMagicPickerOpen(true) },
        !direct && { label: 'Group members', icon: Users, onSelect: onMembers },
        direct && { label: 'Clear Chat', icon: Trash2, danger: true, onSelect: () => setClearOpen(true) },
      ]} />
    </header>
    <ErrorNotice>{chat.error}</ErrorNotice>
    <ErrorNotice>{appearance.error}</ErrorNotice>
    <div className={`chat-scene ${background ? 'has-theme' : ''} ${magic.active ? 'has-magic' : ''}`}>
      <ChatBackground src={background} />
      {magic.active && <MagicAtmosphere effectId={magic.active.effect_id} seed={conversation.id} clock={magic.clock} appliedAt={magic.active.applied_at} expiresAt={magic.active.expires_at} paused={magicPickerOpen || themePickerOpen} />}
      {magicNotice && <div className="magic-confirmation" role="status"><Sparkles size={13} />{magicNotice}</div>}
      <MessageList key={String(shadow)} shadow={shadow} {...chat} members={conversation.members} userId={userId} title={title} onRead={(messageId) => onRead(conversation.id, messageId)} />
      <div className="typing-indicator" role="status">{typingNames.length ? `${typingNames.slice(0, 3).join(', ')}${typingNames.length > 3 ? ' and others' : ''} ${typingNames.length === 1 ? 'is' : 'are'} typing…` : ''}</div>
      <MessageInput title={title} send={chat.send} onTyping={(value) => sendTyping(conversation.id, value)} />
    </div>
    {clearOpen && <Modal title="Clear Chat?" description="This hides all current messages with this person from your view only. Their complete history stays intact. New messages will appear normally. This cannot be undone." onClose={() => { if (!clearing) setClearOpen(false) }}><ErrorNotice>{clearError}</ErrorNotice><div className="editor-actions"><button className="button secondary" disabled={clearing} onClick={() => setClearOpen(false)}>Cancel</button><button className="button danger-button" disabled={clearing} onClick={clear}>{clearing ? 'Clearing…' : 'Clear Chat'}</button></div></Modal>}
    {themePickerOpen && <ThemePickerModal conversationId={conversation.id} userId={userId} theme={appearance.theme} onSave={appearance.save} onClose={() => setThemePickerOpen(false)} />}
    {direct && magicPickerOpen && <MagicPickerModal active={magic.active} remaining={magic.remaining} loading={magic.loading} error={magic.error} onApply={applyMagic} onRemove={removeMagic} onClose={() => setMagicPickerOpen(false)} />}
  </main>
}
