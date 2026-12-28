import { supabase } from './supabase'
import { validateVoice, voiceMime } from '../lib/voice'

async function checked(request) { const { data, error } = await request; if (error) throw error; return data }

export async function sendVoice(conversationId, attachment, pending) {
  validateVoice(attachment.file, attachment.duration)
  if (!pending.upload) {
    try {
      const rows = await checked(supabase.rpc('reserve_chat_voice', {
        target_conversation: conversationId, voice_mime: voiceMime(attachment.file.type),
        voice_bytes: attachment.file.size, voice_duration_ms: Math.round(attachment.duration * 1000),
      }))
      pending.upload = rows[0]
      pending.kind = 'voice'
    } catch (error) {
      if (error.code === 'PGRST202') throw new Error('Voice notes are not available yet. Please ask the app owner to enable them.')
      throw error
    }
  }
  if (!pending.uploaded) {
    const mime = voiceMime(attachment.file.type)
    // Storage reads a multipart Blob's type, not the contentType option.
    const file = attachment.file.slice(0, attachment.file.size, mime)
    const { error } = await supabase.storage.from('chat-voice-notes').upload(pending.upload.storage_path, file, { contentType: mime, upsert: false, cacheControl: '60' })
    if (error && String(error.statusCode) !== '409' && !/already exists|duplicate/i.test(error.message)) throw error
    pending.uploaded = true
  }
  try { return await checked(supabase.rpc('finalize_chat_voice', { upload_id: pending.upload.id, message_id: pending.id })) }
  catch (error) {
    if (/reservation expired/i.test(error.message)) {
      pending.upload = null; pending.uploaded = false
      throw new Error('The voice-note upload expired. Send again to start a fresh upload.')
    }
    throw error
  }
}
export async function requestVoiceCleanup(id) {
  if (!id) return
  try { await supabase.functions.invoke('cleanup-images', { body: { voice_id: id } }) } catch { /* The scheduled worker retries queued files. */ }
}
export async function abandonVoice(pending) {
  if (!pending?.upload) return
  try { await checked(supabase.rpc('cancel_chat_voice', { upload_id: pending.upload.id })); await requestVoiceCleanup(pending.upload.id) } catch { /* Stale reservations are swept by the scheduled worker. */ }
}
export const downloadVoice = (path) => checked(supabase.storage.from('chat-voice-notes').download(path))
