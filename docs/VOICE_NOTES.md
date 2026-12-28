# Mobile chat and voice notes

The header keeps the conversation name, connection indicator and three-dot menu visible.
Conversation options contains Shadow Mode, Change theme, Chat Magic (direct chats), Group members (groups), and Clear Chat (direct chats).
Menus support touch, outside dismissal, Escape, arrow keys, Home and End. Long names truncate without pushing controls off screen.
The composer groups image and emoji actions under +. Phone keyboards insert a new line with Enter; the send button sends the message.

Tap the microphone in an empty composer to start recording. Tap stop to preview, then send or discard the note.
Recording stops into a preview when the app becomes hidden or the audio track ends. Cancelling, stopping or leaving the conversation releases the microphone.
Microphone denial and unsupported recording contexts show a recoverable error. Recording never sends automatically.
Playback supports play/pause, seeking and 1×/1.5×/2× speed. Starting another note pauses the first.
Shadow Mode masks voice notes and removes the player when the reveal ends, stopping playback.

## Rollout

1. Apply migrations 001–006 if needed, then apply [`007_voice_notes.sql`](../supabase/migrations/007_voice_notes.sql). Do not reset the database or rerun existing migrations.
2. Redeploy the existing Edge Function: `supabase functions deploy cleanup-images`. It now handles both image and voice-note queues. Keep its existing `IMAGE_CLEANUP_SECRET` and scheduler. There is no new secret, function endpoint or scheduled job.
3. Ensure the existing cleanup schedule is enabled using the setup in [MESSAGING_UPGRADE.md](MESSAGING_UPGRADE.md). Expired and abandoned voice files are removed through the Storage API by that worker.
4. Deploy the frontend. Before 007 is applied, message reads fall back to the previous schema and text/image chat remains usable. Sending a voice note reports that the server upgrade is needed. Reload after the migration to refresh the cached schema capability.

The additive migration preserves existing messages, images, reactions, memberships, and private history cutoffs. It adds a private `chat-voice-notes` bucket, upload reservations and `voice` messages with a foreign key to their metadata. Uploads are immutable. Only the sender can finalize or delete a note, and only current members with visible history can download it. Clearing a direct chat hides its voice metadata and downloads for that user while retaining the other participant's history. Removed group members lose access immediately on subsequent requests.

Notes are capped at **5 minutes and 8 MB**, and remain available for **30 days**, matching image retention. Expiry/deletion denies new downloads immediately; scheduled cleanup removes the bytes later. Metadata and message positions remain as unavailable/deleted placeholders. Pending reservations expire after one hour. Retries reuse the same message ID and upload reservation to avoid duplicate messages or uploads.

## Browser and desktop support

Recording uses [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder) and negotiates WebM/Opus, MP4 or Ogg according to browser support. Blob MIME parameters are normalized for Storage validation. There is no transcription, generated audio or additional recording dependency.

Microphone access requires permission and a [secure context](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) such as HTTPS or localhost. An HTTP LAN address is insufficient for recording on a phone; serve development over HTTPS. Playback depends on the receiving browser's audio codec support and reports a playback error if decoding is unavailable. Test Safari on iOS and Chrome on Android with real microphones before production rollout.

The Tauri CSP permits local Blob audio, and macOS includes a microphone usage description. This does not substitute for OS microphone permission or verification of recording support in each desktop WebView.

## Verification

- `npm run lint`
- `npm test`: includes the voice limits/format/cleanup tests and a real PostgreSQL (PGlite) migration/RLS test covering retries, ownership, validation, expiry, cancellation, private history and group removal.
- `npm run build`
- Optional browser regression: install Playwright separately, start `npm run dev`, then run `node tests/mobile-chat-ui.mjs`. It uses headless Chrome with a fake microphone and mocked Supabase responses; no live project is changed. Set `PLAYWRIGHT_MODULE` to an existing Playwright module path if it is not installed in the repository. Checks cover 320–1280px layouts, long names, menus, touch Enter behavior, real MediaRecorder capture, microphone release, preview/received playback, seeking, speed, upload retries, cancellation, denied permissions and group actions.

Database tests stub Supabase Auth/Storage schemas; browser tests mock the network. Hosted Auth/Storage/Realtime and real mobile hardware still need deployment smoke testing.
