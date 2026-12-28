-- Incremental voice-note support. Apply after 006_private_history.sql.
-- Existing messages, uploads, memberships and history cutoffs are preserved.
begin;
create table public.chat_voice_uploads (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 user_id uuid not null references public.profiles(id),
 storage_path text not null unique,
 mime_type text not null check (mime_type in ('audio/webm','audio/mp4','audio/ogg')),
 byte_size int not null check (byte_size between 1 and 8388608),
 duration_ms int not null check (duration_ms between 500 and 300000),
 state text not null default 'pending' check (state in ('pending','ready','delete_pending','expired','deleted')),
 created_at timestamptz not null default now(),
 uploaded_at timestamptz,
 expires_at timestamptz,
 cleanup_reason text,
 cleanup_claimed_until timestamptz,
 cleanup_attempts int not null default 0,
 cleanup_error text
);
create index voice_cleanup_idx on public.chat_voice_uploads(state,expires_at,created_at);
alter table public.messages add column voice_id uuid unique references public.chat_voice_uploads(id);
alter table public.messages drop constraint messages_kind_check;
alter table public.messages add constraint messages_kind_check check (kind in ('text','image','voice'));
alter table public.messages drop constraint messages_content_check;
alter table public.messages add constraint messages_content_check check (
 (deleted_at is not null and content='') or
 (deleted_at is null and (
  (kind='text' and image_id is null and voice_id is null and length(btrim(content)) between 1 and 4000) or
  (kind='image' and image_id is not null and voice_id is null and length(content)<=4000) or
  (kind='voice' and voice_id is not null and image_id is null and content='')
 ))
);
alter table public.chat_voice_uploads enable row level security;
revoke all on public.chat_voice_uploads from anon,authenticated;
grant select(id,conversation_id,user_id,storage_path,mime_type,byte_size,duration_ms,state,created_at,uploaded_at,expires_at) on public.chat_voice_uploads to authenticated;
grant all on public.chat_voice_uploads to service_role;
create policy voice_metadata_members on public.chat_voice_uploads for select to authenticated using (
 private.is_member(conversation_id) and ((user_id=auth.uid() and state='pending') or
 exists(select 1 from public.messages m where m.voice_id=chat_voice_uploads.id))
);

create function public.reserve_chat_voice(target_conversation uuid,voice_mime text,voice_bytes int,voice_duration_ms int)
returns table(id uuid,storage_path text) language plpgsql security definer set search_path='' as $$
declare vid uuid:=gen_random_uuid(); path text;
begin
 if auth.uid() is null or not private.is_member(target_conversation) then raise exception 'Conversation unavailable'; end if;
 if voice_mime is null or voice_mime not in ('audio/webm','audio/mp4','audio/ogg') then raise exception 'Unsupported voice format'; end if;
 path:=target_conversation::text||'/'||auth.uid()::text||'/'||vid::text||case voice_mime when 'audio/mp4' then '.m4a' when 'audio/ogg' then '.ogg' else '.webm' end;
 insert into public.chat_voice_uploads(id,conversation_id,user_id,storage_path,mime_type,byte_size,duration_ms)
 values(vid,target_conversation,auth.uid(),path,voice_mime,voice_bytes,voice_duration_ms);
 return query select vid,path;
end $$;
create function public.finalize_chat_voice(upload_id uuid,message_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v public.chat_voice_uploads; object_time timestamptz;
begin
 select * into v from public.chat_voice_uploads where id=upload_id for update;
 if auth.uid() is null or v.user_id is distinct from auth.uid() or not private.is_member(v.conversation_id) then raise exception 'Voice note unavailable'; end if;
 if exists(select 1 from public.messages m where m.id=message_id and m.voice_id=v.id and m.sender_id=auth.uid()) then return message_id; end if;
 if v.state<>'pending' or v.created_at<now()-interval '1 hour' then raise exception 'Upload reservation expired'; end if;
 select created_at into object_time from storage.objects where bucket_id='chat-voice-notes' and name=v.storage_path
 and (metadata->>'size')::bigint=v.byte_size and metadata->>'mimetype'=v.mime_type;
 if object_time is null then raise exception 'Voice upload not found or invalid'; end if;
 update public.chat_voice_uploads set state='ready',uploaded_at=object_time,expires_at=object_time+interval '30 days' where id=v.id;
 insert into public.messages(id,conversation_id,sender_id,content,kind,voice_id) values(message_id,v.conversation_id,auth.uid(),'','voice',v.id);
 return message_id;
end $$;
create function public.cancel_chat_voice(upload_id uuid) returns void
language sql security definer set search_path='' as $$
 update public.chat_voice_uploads set state='delete_pending',cleanup_reason='abandoned',cleanup_claimed_until=null
 where id=upload_id and user_id=auth.uid() and state='pending';
$$;
create function private.can_upload_voice(path text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.chat_voice_uploads v where v.storage_path=path and v.user_id=auth.uid()
 and v.state='pending' and v.created_at>now()-interval '1 hour' and private.is_member(v.conversation_id));
$$;
create function private.can_read_voice(path text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.chat_voice_uploads v join public.messages m on m.voice_id=v.id
 where v.storage_path=path and v.state='ready' and v.expires_at>now() and m.deleted_at is null
 and private.message_visible(m.id));
$$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('chat-voice-notes','chat-voice-notes',false,8388608,array['audio/webm','audio/mp4','audio/ogg'])
 on conflict(id) do update set public=false,file_size_limit=8388608,allowed_mime_types=excluded.allowed_mime_types;
create policy chat_voice_upload on storage.objects for insert to authenticated
 with check(bucket_id='chat-voice-notes' and private.can_upload_voice(name));
create policy chat_voice_download on storage.objects for select to authenticated
 using(bucket_id='chat-voice-notes' and private.can_read_voice(name));

create or replace function public.delete_message(target_message uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare m public.messages;
begin
 select * into m from public.messages where id=target_message for update;
 if auth.uid() is null or m.sender_id is distinct from auth.uid() or not private.is_member(m.conversation_id) then raise exception 'You can only delete your own messages'; end if;
 update public.messages set content='',deleted_at=coalesce(deleted_at,now()),updated_at=now() where id=m.id;
 update public.message_reactions set removed_at=now() where message_id=m.id;
 if m.image_id is not null then
  update public.chat_image_uploads set state='delete_pending',cleanup_reason='deleted',cleanup_claimed_until=null
  where id=m.image_id and state not in ('expired','deleted');
 end if;
 if m.voice_id is not null then
  update public.chat_voice_uploads set state='delete_pending',cleanup_reason='deleted',cleanup_claimed_until=null
  where id=m.voice_id and state not in ('expired','deleted');
 end if;
 return coalesce(m.image_id,m.voice_id);
end $$;
create or replace function private.message_is_active(mid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.messages m
 left join public.chat_image_uploads i on i.id=m.image_id
 left join public.chat_voice_uploads v on v.id=m.voice_id
 where m.id=mid and m.deleted_at is null and private.message_visible(m.id)
 and (m.kind='text' or (m.kind='image' and i.state='ready' and i.expires_at>now())
 or (m.kind='voice' and v.state='ready' and v.expires_at>now())));
$$;
create or replace function public.conversation_unreads() returns table(conversation_id uuid,unread_count bigint)
language sql stable security definer set search_path='' as $$
 select cm.conversation_id,count(m.id) from public.conversation_members cm
 left join public.messages m on m.conversation_id=cm.conversation_id and m.sender_id<>auth.uid()
 and (m.created_at,m.id)>(cm.last_read_at,cm.last_read_id) and (cm.cleared_at is null or m.created_at>cm.cleared_at) and m.deleted_at is null
 and (m.kind='text' or (m.kind='image' and exists(select 1 from public.chat_image_uploads i where i.id=m.image_id and i.state='ready' and i.expires_at>now()))
 or (m.kind='voice' and exists(select 1 from public.chat_voice_uploads v where v.id=m.voice_id and v.state='ready' and v.expires_at>now())))
 where cm.user_id=auth.uid() group by cm.conversation_id;
$$;

create function public.claim_voice_cleanup(batch_size int default 100) returns table(id uuid,storage_path text)
language sql security definer set search_path='' as $$
 with candidates as (
  select v.id from public.chat_voice_uploads v
  where (v.state='delete_pending' or (v.state='ready' and v.expires_at<=now()) or (v.state='pending' and v.created_at<now()-interval '1 hour'))
  and (v.cleanup_claimed_until is null or v.cleanup_claimed_until<now())
  order by v.created_at limit least(greatest(batch_size,1),100) for update skip locked
 ) update public.chat_voice_uploads v set state='delete_pending',
 cleanup_reason=coalesce(v.cleanup_reason,case when v.expires_at<=now() then 'expired' else 'abandoned' end),
 cleanup_claimed_until=now()+interval '2 minutes',cleanup_attempts=v.cleanup_attempts+1
 from candidates c where v.id=c.id returning v.id,v.storage_path;
$$;
create function public.complete_voice_cleanup(upload_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.chat_voice_uploads set state=case when cleanup_reason='expired' then 'expired' else 'deleted' end,
 cleanup_claimed_until=null,cleanup_error=null where id=upload_id and state='delete_pending';
 update public.messages set updated_at=now() where voice_id=upload_id;
 update public.message_reactions set removed_at=now() where message_id in(select id from public.messages where voice_id=upload_id);
end $$;
create function public.fail_voice_cleanup(upload_id uuid,error_text text) returns void
language sql security definer set search_path='' as $$
 update public.chat_voice_uploads set cleanup_error=left(error_text,500),cleanup_claimed_until=now()+interval '2 minutes'
 where id=upload_id and state='delete_pending';
$$;
revoke all on function private.can_upload_voice(text),private.can_read_voice(text) from public,anon,authenticated;
grant execute on function private.can_upload_voice(text),private.can_read_voice(text) to authenticated;
revoke all on function public.reserve_chat_voice(uuid,text,int,int),public.finalize_chat_voice(uuid,uuid),public.cancel_chat_voice(uuid) from public,anon,authenticated;
grant execute on function public.reserve_chat_voice(uuid,text,int,int),public.finalize_chat_voice(uuid,uuid),public.cancel_chat_voice(uuid) to authenticated;
revoke all on function public.claim_voice_cleanup(int),public.complete_voice_cleanup(uuid),public.fail_voice_cleanup(uuid,text) from public,anon,authenticated;
grant execute on function public.claim_voice_cleanup(int),public.complete_voice_cleanup(uuid),public.fail_voice_cleanup(uuid,text) to service_role;
commit;
