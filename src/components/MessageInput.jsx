import { useEffect, useRef, useState } from 'react'
import { ImagePlus, LoaderCircle, Mic, Plus, SendHorizontal, Smile, X } from 'lucide-react'
import { ErrorNotice } from './Shared'
import { createMessageId, errorMessage } from '../lib/chat'
import { insertEmoji } from '../lib/messaging'
import { abandonImage, compressImage } from '../services/images'
import { abandonVoice } from '../services/voice'
import ActionMenu from './ActionMenu'
import EmojiPicker from './EmojiPicker'
import VoiceRecorder from './VoiceRecorder'
import VoicePlayer from './VoicePlayer'

const abandon = (pending) => pending?.kind === 'voice' ? abandonVoice(pending) : abandonImage(pending)

export default function MessageInput({ title, send, onTyping }) {
  const [content, setContent] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [preview, setPreview] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picker, setPicker] = useState(false)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null), textarea = useRef(null), fileInput = useRef(null), emojiAnchor = useRef(null)
  const selection = useRef({ start: 0, end: 0 }), prepareVersion = useRef(0), typingTimer = useRef(null), sending = useRef(false)
  const latestTyping = useRef(onTyping)
  latestTyping.current = onTyping
  useEffect(() => {
    if (!attachment) { setPreview(''); return }
    const url = URL.createObjectURL(attachment.file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [attachment])
  useEffect(() => () => {
    prepareVersion.current++; clearTimeout(typingTimer.current); latestTyping.current?.(false)
    // An in-flight send owns its reservation until it finishes.
    if (!sending.current) void abandon(pending.current)
  }, [])
  function typing(value) {
    onTyping?.(Boolean(value)); clearTimeout(typingTimer.current)
    if (value) typingTimer.current = setTimeout(() => latestTyping.current?.(false), 2000)
  }
  async function chooseImage(file) {
    if (!file || busy || recording || attachment?.kind === 'voice') return
    const request = ++prepareVersion.current
    setPreparing(true); setError('')
    try {
      const compressed = await compressImage(file)
      if (request !== prepareVersion.current) return
      void abandon(pending.current); pending.current = null; setAttachment({ ...compressed, kind: 'image' })
    } catch (err) { if (request === prepareVersion.current) setError(errorMessage(err)) }
    finally { if (request === prepareVersion.current) setPreparing(false) }
  }
  function discard() {
    void abandon(pending.current); pending.current = null; setAttachment(null); setError('')
  }
  async function submit(event) {
    event.preventDefault()
    if (sending.current || busy || preparing || recording || (!content.trim() && !attachment)) return
    sending.current = true
    setBusy(true); setError(''); typing(false)
    const text = attachment?.kind === 'voice' ? '' : content.trim()
    try {
      if (!pending.current || pending.current.content !== text || pending.current.file !== attachment?.file) {
        void abandon(pending.current)
        pending.current = { content: text, file: attachment?.file, kind: attachment?.kind, id: createMessageId() }
      }
      await send(text, pending.current, attachment)
      setContent(''); setAttachment(null); pending.current = null
      selection.current = { start: 0, end: 0 }
      if (textarea.current) textarea.current.style.height = 'auto'
    } catch (err) { setError(errorMessage(err)) }
    finally {
      sending.current = false; setBusy(false)
      if (attachment?.kind !== 'voice' && !window.matchMedia('(pointer: coarse)').matches) requestAnimationFrame(() => textarea.current?.focus())
    }
  }
  function emoji(value) {
    const result = insertEmoji(content, selection.current.start, selection.current.end, value)
    if (result.text.length > 4000) return
    setContent(result.text); selection.current = { start: result.cursor, end: result.cursor }; typing(true)
    requestAnimationFrame(() => { textarea.current?.focus(); textarea.current?.setSelectionRange(result.cursor, result.cursor) })
  }
  const voice = attachment?.kind === 'voice'
  const canSend = Boolean(content.trim() || attachment)
  return <div className="composer-wrap">
    <ErrorNotice>{error}</ErrorNotice>
    {(preparing || (attachment && !voice)) && <div className="attachment-preview">
      {preparing ? <><LoaderCircle size={18} className="spin" />Compressing image…</> : <>
        <img src={preview} alt="Image ready to send" /><span>{Math.ceil(attachment.file.size / 1024)} KB · available for 30 days</span>
        <button type="button" className="icon-button" aria-label="Remove attached image" disabled={busy} onClick={discard}><X size={17} /></button>
      </>}
    </div>}
    {recording ? <VoiceRecorder onCancel={() => setRecording(false)} onRecorded={(note) => { setAttachment(note); setRecording(false) }} onError={(message) => { setRecording(false); setError(message) }} /> : <form className={`composer ${voice ? 'voice-composer' : ''}`} onSubmit={submit}>
      {voice ? <>
        <button type="button" className="icon-button danger" aria-label="Discard voice note" disabled={busy} onClick={discard}><X size={19} /></button>
        <div className="voice-draft"><span>Voice note · available for 30 days</span>{preview && <VoicePlayer key={preview} src={preview} duration={attachment.duration} label="Voice note preview" />}</div>
      </> : <>
        <div className="composer-tools"><ActionMenu label="Add to message" icon={Plus} anchorRef={emojiAnchor} disabled={busy || preparing} items={[
          { label: 'Attach image', icon: ImagePlus, onSelect: () => fileInput.current?.click() },
          { label: 'Emoji', icon: Smile, onSelect: () => setPicker(true) },
        ]} /></div>
        <textarea ref={textarea} rows={1} aria-label={`Message ${title}`} placeholder="Message…" value={content} disabled={busy} maxLength={4000}
          onSelect={(event) => { selection.current = { start: event.target.selectionStart, end: event.target.selectionEnd } }}
          onChange={(event) => { setContent(event.target.value); typing(event.target.value.trim().length > 0); event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px` }}
          onPaste={(event) => { const item = [...event.clipboardData.items].find((item) => item.kind === 'file' && item.type.startsWith('image/')); if (item) { event.preventDefault(); void chooseImage(item.getAsFile()) } }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); void submit(event) } }} />
      </>}
      {canSend ? <button type="submit" className="send-button" disabled={busy || preparing} aria-label={busy ? 'Sending message' : voice ? 'Send voice note' : 'Send message'}>{busy ? <LoaderCircle size={19} className="spin" /> : <SendHorizontal size={19} />}</button> : <button type="button" className="send-button" aria-label="Record voice note" title="Record a voice note" disabled={busy || preparing} onClick={() => { setError(''); setPicker(false); typing(false); setRecording(true) }}><Mic size={20} /></button>}
    </form>}
    <input type="file" ref={fileInput} hidden accept="image/jpeg,image/png,image/webp" onChange={(event) => { void chooseImage(event.target.files?.[0]); event.target.value = '' }} />
    <div className="composer-hint"><span>{recording ? 'Up to 5 minutes. Stop to preview before sending.' : 'Just a conversation between friends.'}</span><span><kbd>Enter</kbd> to send · <kbd>Shift + Enter</kbd> for a new line</span></div>
    {picker && !recording && <EmojiPicker anchorRef={emojiAnchor} onSelect={emoji} onClose={() => setPicker(false)} />}
  </div>
}
