-- Recover a missing Storage object without rewriting historic attachment records.
-- Idempotency is serialized by register_sgas_document's application-row lock.
drop index public.sgas_document_once;
create index sgas_document_source_lookup on public.application_documents(application_id,generated_source_hash,generated_locale)
 where kind='sgas_experience';

create or replace function public.register_sgas_document(app_id uuid,actor_id uuid,expected_revision integer,source jsonb,object_path text,original_name text,bytes bigint,checksum text,locale text,actor_session_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.applications; result uuid; role_claim text; output jsonb;
begin
 role_claim:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'role';
 if role_claim is distinct from 'service_role' then raise exception 'GLF_SGAS_FORBIDDEN' using errcode='42501'; end if;
 select * into a from public.applications where id=app_id for update;
 if not found or a.applicant_id<>actor_id or not exists(select 1 from public.profiles p where p.id=actor_id and p.active and p.role='applicant' and p.archived_at is null and p.access_kind='standard'
 and (p.sessions_revoked_before is null or exists(select 1 from auth.sessions s where s.user_id=p.id and s.id=actor_session_id and s.created_at>p.sessions_revoked_before))) or a.deletion_pending
 or exists(select 1 from private.partner_removals where application_id=a.id)
 or not exists(select 1 from public.calls c where c.id=a.call_id and
 ((a.stage=1 and c.status='published' and now() between c.opens_at and c.closes_at and (a.status='draft' or a.correction_deadline>now()))
 or (a.stage=2 and a.phase2_deadline>now() and (a.status in('selected_for_phase2','phase2_draft') or a.correction_deadline>now()))))
 then raise exception 'GLF_APPLICATION_LOCKED'; end if;
 -- The service identity is not the applicant: use an independent owner/deadline check.
 if a.revision<>expected_revision then raise exception 'GLF_VERSION_CONFLICT'; end if;
 if source is distinct from private.sgas_source(a.payload) then raise exception 'GLF_VERSION_CONFLICT'; end if;
 perform private.validate_sgas(a.payload,true,1);
 if locale is null or locale not in('es','en') or bytes not between 1 and 4194304 or checksum !~ '^[a-f0-9]{64}$' or length(original_name)>240
 or object_path !~ ('^'||app_id::text||'/system/sgas/[a-f0-9-]{36}\.pdf$') then raise exception 'GLF_INVALID_SGAS'; end if;
 if not exists(select 1 from storage.objects where bucket_id='application-files' and name=object_path and (metadata->>'size')::bigint=bytes) then raise exception 'GLF_UPLOAD_MISSING'; end if;
 -- The application row is locked above: concurrent retries reuse one verified file.
 select d.id into result from public.application_documents d
 join storage.objects o on o.bucket_id='application-files' and o.name=d.storage_path
 where d.application_id=a.id and d.kind='sgas_experience' and d.generation_source=source
 and d.generated_locale=locale and (o.metadata->>'size')::bigint=d.size_bytes
 order by d.created_at desc limit 1;
 if result is null then
 insert into public.application_documents(application_id,kind,storage_path,file_name,content_type,size_bytes,sha256,uploaded_by,generation_source,generated_source_hash,generated_locale)
 values(a.id,'sgas_experience',object_path,original_name,'application/pdf',bytes,checksum,actor_id,source,encode(sha256(convert_to(source::text,'UTF8')),'hex'),locale) returning id into result;
 insert into public.application_events(application_id,actor_id,event_type,detail) values(a.id,actor_id,'document_added',jsonb_build_object('document_id',result,'kind','sgas_experience','generated',true));
 end if;
 select jsonb_build_object('id',d.id,'file_name',d.file_name,'kind',d.kind,'created_at',d.created_at,'generation_source',d.generation_source,'generated_locale',d.generated_locale,'storage_path',d.storage_path) into output from public.application_documents d where d.id=result;
 return output;
end $$;


-- Security invoker preserves both application-document and Storage RLS.
create function public.sgas_attachment_ids(app_id uuid) returns setof uuid
language sql stable security invoker set search_path='' as $$
 select d.id from public.application_documents d
 join storage.objects o on o.bucket_id='application-files' and o.name=d.storage_path
 where d.application_id=app_id and d.kind='sgas_experience'
 and (o.metadata->>'size')::bigint=d.size_bytes
$$;
revoke all on function public.sgas_attachment_ids(uuid) from public,anon;
grant execute on function public.sgas_attachment_ids(uuid) to authenticated;

create or replace function private.filter_sgas_snapshot() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if jsonb_typeof(new.payload->'attachments')='array' then
  new.payload:=jsonb_set(new.payload,'{attachments}',coalesce((select jsonb_agg(f) from jsonb_array_elements(new.payload->'attachments') f where f->>'kind'<>'sgas_experience' or exists(select 1 from public.application_documents d join storage.objects o on o.bucket_id='application-files' and o.name=d.storage_path and (o.metadata->>'size')::bigint=d.size_bytes where d.id::text=f->>'id' and d.application_id=new.application_id and d.generation_source=private.sgas_source(new.payload))),'[]'));
 end if;
 return new;
end $$;
