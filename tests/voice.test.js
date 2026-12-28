import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_VOICE_SECONDS, MAX_VOICE_BYTES, formatVoiceTime, microphoneError, recordingMime, validateVoice, voiceExpired, voiceMime } from '../src/lib/voice.js'
import { canReact, notificationText } from '../src/lib/messaging.js'
import { cleanVoice, runCleanup } from '../supabase/functions/cleanup-images/worker.js'

test('voice recording negotiates browser formats and normalizes codec parameters', () => {
  assert.equal(recordingMime({ isTypeSupported: (type) => type === 'audio/mp4' }), 'audio/mp4')
  assert.equal(recordingMime({ isTypeSupported: (type) => type === 'audio/webm;codecs=opus' }), 'audio/webm;codecs=opus')
  assert.equal(recordingMime({}), '')
  assert.equal(voiceMime('Audio/WebM;codecs=opus'), 'audio/webm')
  for (const type of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']) validateVoice(new Blob(['recording'], { type }), 10)
})
test('voice limits reject empty, invalid, oversized and too-short recordings', () => {
  const valid = new Blob(['voice'], { type: 'audio/mp4' })
  for (const duration of [0, 0.49, MAX_VOICE_SECONDS + 1, NaN, Infinity]) assert.throws(() => validateVoice(valid, duration), /half a second/)
  validateVoice(valid, 0.5); validateVoice(valid, MAX_VOICE_SECONDS)
  assert.throws(() => validateVoice(new Blob([], { type: 'audio/mp4' }), 1), /empty/)
  assert.throws(() => validateVoice({ type: 'audio/mp4', size: MAX_VOICE_BYTES + 1 }, 1), /8 MB/)
  assert.throws(() => validateVoice(new Blob(['x'], { type: 'text/plain' }), 1), /supported/)
  assert.equal(formatVoiceTime(65.9), '1:05')
  assert.equal(formatVoiceTime(300), '5:00')
  assert.equal(formatVoiceTime(Infinity), '0:00')
})
test('microphone failures tell the user how to recover', () => {
  assert.match(microphoneError({ name: 'NotAllowedError' }), /Allow the microphone/)
  assert.match(microphoneError({ name: 'NotFoundError' }), /No microphone/)
  assert.match(microphoneError({ name: 'NotReadableError' }), /other apps/)
})
test('voice notes integrate with expiry, reactions and notification previews', () => {
  const now = 1000, voice = { state: 'ready', expires_at: new Date(now + 1000).toISOString() }
  assert.equal(voiceExpired(voice, now), false)
  assert.equal(canReact({ kind: 'voice', voice }, now), true)
  assert.equal(canReact({ kind: 'voice', voice }, now + 1000), false)
  assert.equal(canReact({ kind: 'voice', voice, deleted_at: 'now' }, now), false)
  assert.equal(voiceExpired({ ...voice, state: 'delete_pending' }, now), true)
  assert.equal(voiceExpired(null, now), true)
  assert.equal(notificationText({ kind: 'voice', content: '' }), 'Sent a voice note')
})
test('voice cleanup uses its private bucket and durable completion/failure RPCs', async () => {
  const calls = []
  const api = {
    storage: { from: (bucket) => ({ remove: async (paths) => { calls.push([bucket, paths]); return { error: null } } }) },
    rpc: async (name, args) => { calls.push([name, args]); return { error: null } },
  }
  assert.equal(await cleanVoice(api, { id: 'voice', storage_path: 'private/note.m4a' }), true)
  assert.deepEqual(calls[0], ['chat-voice-notes', ['private/note.m4a']])
  assert.equal(calls[1][0], 'complete_voice_cleanup')
  api.storage.from = () => ({ remove: async () => ({ error: { message: 'storage unavailable' } }) })
  assert.equal(await cleanVoice(api, { id: 'failed', storage_path: 'note' }, async () => {}), false)
  assert.equal(calls.at(-1)[0], 'fail_voice_cleanup')
})
test('scheduled cleanup drains both media types and tolerates pre-upgrade databases', async () => {
  const removed = [], completed = [], claimed = new Set()
  const api = {
    storage: { from: (bucket) => ({ remove: async () => { removed.push(bucket); return { error: null } } }) },
    rpc: async (name) => {
      if (name.startsWith('claim_')) { const data = claimed.has(name) ? [] : [{ id: name, storage_path: 'private/path' }]; claimed.add(name); return { data, error: null } }
      completed.push(name); return { error: null }
    },
  }
  assert.deepEqual(await runCleanup(api), { removed: 2, failed: 0 })
  assert.deepEqual(removed, ['chat-images', 'chat-voice-notes'])
  assert.deepEqual(completed, ['complete_image_cleanup', 'complete_voice_cleanup'])
  api.rpc = async (name) => name === 'claim_voice_cleanup' ? { error: { code: 'PGRST202' } } : { data: [], error: null }
  assert.deepEqual(await runCleanup(api), { removed: 0, failed: 0 })
})
