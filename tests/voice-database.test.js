import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const alice = '00000000-0000-0000-0000-000000000011', bob = '00000000-0000-0000-0000-000000000012', eve = '00000000-0000-0000-0000-000000000013'
test('voice-note migration preserves history and enforces private upload, playback and deletion', async (t) => {
  const db = new PGlite(); t.after(() => db.close())
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage; create schema realtime;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as 'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth,storage,realtime to authenticated,service_role;
    grant execute on function auth.uid() to authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid() primary key,bucket_id text,name text,metadata jsonb,created_at timestamptz default now());
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
    grant all on storage.objects to service_role;
    create table realtime.messages(extension text,topic text);
    alter table realtime.messages enable row level security;
    grant select,insert on realtime.messages to authenticated;
    create function realtime.topic() returns text language sql stable as 'select current_setting(''request.topic'',true)';
    grant execute on function realtime.topic() to authenticated;
  `)


  for (const name of ['001_inside_out.sql', '002_messaging_upgrade.sql', '003_conversation_themes.sql', '004_username_changes.sql', '005_chat_magic.sql', '006_private_history.sql']) await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'))
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows
  const one = async (sql, args = []) => Object.values((await rows(sql, args))[0])[0]
  async function asUser(id) { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id || '']); await db.exec('set role authenticated') }
  for (const [id, username] of [[alice, 'alice'], [bob, 'bob'], [eve, 'eve']]) await db.query('insert into auth.users values($1,$2,$3)', [id, username + '@insideout.invalid', JSON.stringify({ username })])
  await asUser(alice)
  const cid = await one('select public.create_direct($1)', [bob])
  const legacy = await one("insert into public.messages(conversation_id,sender_id,content) values($1,$2,'existing conversation') returning id", [cid, alice])
  await db.exec('reset role')
  const snapshot = await rows('select * from public.messages')
  await db.exec(await readFile(new URL('../supabase/migrations/007_voice_notes.sql', import.meta.url), 'utf8'))
  assert.deepEqual((await rows('select * from public.messages')).map(({ voice_id, ...row }) => { assert.equal(voice_id, null); return row }), snapshot)
  await asUser(alice)
  assert.equal(await one('select content from public.messages where id=$1', [legacy]), 'existing conversation')
  const reserve = async (conversation = cid, mime = 'audio/webm', size = 100, duration = 2000) => (await rows('select * from public.reserve_chat_voice($1,$2,$3,$4)', [conversation, mime, size, duration]))[0]
  const upload = (voice, mime = 'audio/webm', size = 100) => db.query("insert into storage.objects(bucket_id,name,metadata) values('chat-voice-notes',$1,$2)", [voice.storage_path, JSON.stringify({ size, mimetype: mime })])
  const finalize = (voice, id) => one('select public.finalize_chat_voice($1,$2)', [voice.id, id])
  const mid = '10000000-0000-0000-0000-000000000001'
  let voice
  await t.test('reservation validates membership, format, duration and byte limits', async () => {
    await asUser(eve); await assert.rejects(reserve(), /unavailable/)
    await asUser(alice)
    await assert.rejects(reserve(cid, 'video/webm'), /Unsupported/)
    for (const size of [0, 8388609]) await assert.rejects(reserve(cid, 'audio/webm', size), /check constraint/)
    for (const duration of [0, 499, 300001]) await assert.rejects(reserve(cid, 'audio/webm', 100, duration), /check constraint/)
    voice = await reserve()
    assert.ok(voice.storage_path.startsWith(cid + '/' + alice + '/'))
    await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('chat-voice-notes','guess.webm')"), /row-level security/)
    await asUser(bob)
    await assert.rejects(upload(voice), /row-level security/)
    await assert.rejects(finalize(voice, mid), /unavailable/)
  })
  await t.test('finalization validates the uploaded file and retries without duplicate messages', async () => {
    await asUser(alice)
    await assert.rejects(finalize(voice, mid), /not found or invalid/)
    await upload(voice, 'audio/mp4')
    await assert.rejects(finalize(voice, mid), /not found or invalid/)
    await db.exec('reset role')
    await db.query('update storage.objects set metadata=$2 where name=$1', [voice.storage_path, JSON.stringify({ size: 101, mimetype: 'audio/webm' })])
    await asUser(alice); await assert.rejects(finalize(voice, mid), /not found or invalid/)
    await db.exec('reset role')
    await db.query('update storage.objects set metadata=$2 where name=$1', [voice.storage_path, JSON.stringify({ size: 100, mimetype: 'audio/webm' })])
    await asUser(alice)
    assert.equal(await finalize(voice, mid), mid); assert.equal(await finalize(voice, mid), mid)
    assert.equal(Number(await one('select count(*) from public.messages where voice_id=$1', [voice.id])), 1)
    const [metadata] = await rows('select duration_ms,uploaded_at,expires_at from public.chat_voice_uploads where id=$1', [voice.id])
    assert.equal(metadata.duration_ms, 2000)
    assert.equal(new Date(metadata.expires_at) - new Date(metadata.uploaded_at), 30 * 86400000)
    await assert.rejects(db.query('select public.edit_message($1,$2)', [mid, 'change']), /cannot be edited/)
  })
  await t.test('members can listen and react; outsiders and cleared history cannot read files', async () => {
    await asUser(eve)
    assert.deepEqual(await rows('select id from public.chat_voice_uploads'), [])
    assert.deepEqual(await rows("select * from storage.objects where bucket_id='chat-voice-notes'"), [])
    await assert.rejects(db.query('select public.toggle_reaction($1,$2)', [mid, '👍']), /unavailable/)
    await asUser(bob)
    assert.equal((await rows("select * from storage.objects where name=$1", [voice.storage_path])).length, 1)
    assert.equal((await rows('select id from public.chat_voice_uploads')).length, 1)
    assert.equal(Number((await rows('select * from public.conversation_unreads()'))[0].unread_count), 2)
    await db.query('select public.toggle_reaction($1,$2)', [mid, '👍'])
    await db.query('select public.clear_conversation_history($1)', [cid])
    assert.deepEqual(await rows('select id from public.chat_voice_uploads'), [])
    assert.deepEqual(await rows('select * from storage.objects where name=$1', [voice.storage_path]), [])
    assert.equal(Number((await rows('select * from public.conversation_unreads()'))[0].unread_count), 0)
    await asUser(alice)
    assert.equal((await rows('select * from storage.objects where name=$1', [voice.storage_path])).length, 1)
  })
  await t.test('sender deletion immediately denies playback and queues physical cleanup', async () => {
    await asUser(bob); await assert.rejects(db.query('select public.delete_message($1)', [mid]), /own messages/)
    await asUser(alice)
    assert.equal(await one('select public.delete_message($1)', [mid]), voice.id)
    assert.deepEqual(await rows('select * from storage.objects where name=$1', [voice.storage_path]), [])
    assert.equal(await one('select state from public.chat_voice_uploads where id=$1', [voice.id]), 'delete_pending')
    await assert.rejects(db.query('select public.toggle_reaction($1,$2)', [mid, '👍']), /unavailable/)
    await assert.rejects(db.query('select * from public.claim_voice_cleanup(100)'), /permission denied/)
    await db.exec('reset role; set role service_role')
    assert.equal((await rows('select * from public.claim_voice_cleanup(100)')).length, 1)
    assert.equal((await rows('select * from public.claim_voice_cleanup(100)')).length, 0)
    await db.query('select public.complete_voice_cleanup($1)', [voice.id])
    assert.equal(await one('select state from public.chat_voice_uploads where id=$1', [voice.id]), 'deleted')
  })
  await t.test('expired and abandoned uploads are inaccessible and swept with retryable leases', async () => {
    await asUser(alice)
    const expired = await reserve(), orphan = await reserve(), cancelled = await reserve()
    await upload(expired); await upload(orphan)
    const expiredId = '10000000-0000-0000-0000-000000000002'
    await finalize(expired, expiredId)
    await asUser(bob)
    await db.query('select public.cancel_chat_voice($1)', [orphan.id])
    await asUser(alice)
    assert.equal(await one('select state from public.chat_voice_uploads where id=$1', [orphan.id]), 'pending')
    await db.query('select public.cancel_chat_voice($1)', [cancelled.id])
    await assert.rejects(finalize(cancelled, '10000000-0000-0000-0000-000000000003'), /reservation expired/)
    await db.exec('reset role')
    await db.query("update public.chat_voice_uploads set expires_at=now()-interval '1 second' where id=$1", [expired.id])
    await db.query("update public.chat_voice_uploads set created_at=now()-interval '2 hours' where id=$1", [orphan.id])
    await asUser(bob)
    assert.deepEqual(await rows('select * from storage.objects'), [])
    assert.equal(Number((await rows('select * from public.conversation_unreads()'))[0].unread_count), 0)
    await assert.rejects(db.query('select public.toggle_reaction($1,$2)', [expiredId, '👍']), /unavailable/)
    await db.exec('reset role; set role service_role')
    const batch = await rows('select * from public.claim_voice_cleanup(100)')
    assert.equal(batch.length, 3)
    await db.query('select public.fail_voice_cleanup($1,$2)', [orphan.id, 'temporary failure'])
    assert.equal(await one('select cleanup_error from public.chat_voice_uploads where id=$1', [orphan.id]), 'temporary failure')
    await db.query('select public.complete_voice_cleanup($1)', [expired.id])
    assert.equal(await one('select state from public.chat_voice_uploads where id=$1', [expired.id]), 'expired')
    await asUser(alice)
    await assert.rejects(finalize(orphan, '10000000-0000-0000-0000-000000000004'), /reservation expired/)
  })
  await t.test('group removal revokes voice metadata, uploads and playback; anonymous access is denied', async () => {
    await asUser(alice)
    const group = await one('select public.create_group($1,$2)', ['Voice group', [bob]])
    const note = await reserve(group, 'audio/mp4')
    await upload(note, 'audio/mp4')
    await finalize(note, '10000000-0000-0000-0000-000000000005')
    await asUser(bob)
    assert.equal((await rows('select * from storage.objects where name=$1', [note.storage_path])).length, 1)
    await asUser(alice); await db.query('select public.remove_group_member($1,$2)', [group, bob])
    await asUser(bob)
    assert.deepEqual(await rows('select id from public.chat_voice_uploads where conversation_id=$1', [group]), [])
    assert.deepEqual(await rows('select * from storage.objects where name=$1', [note.storage_path]), [])
    await assert.rejects(reserve(group), /unavailable/)
    await db.exec('reset role; set role anon')
    await assert.rejects(db.query('select id from public.chat_voice_uploads'), /permission denied/)
    await assert.rejects(reserve(), /permission denied/)
  })
})
