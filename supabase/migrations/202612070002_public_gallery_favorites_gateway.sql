begin;

create function public.toggle_shared_gallery_favorite(
  p_share_token text,
  p_photo_id uuid,
  p_guest_session_id uuid,
  p_favorited boolean,
  p_gateway_unlocked boolean default false,
  p_client_name text default null,
  p_client_email text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target_gallery public.galleries%rowtype;
  was_favorited boolean;
  photo_favorites integer;
  selected_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Gallery favorites must use the trusted server gateway'
      using errcode = '42501';
  end if;
  if p_share_token is null or p_share_token !~ '^[0-9a-f]{32}$' then
    raise exception 'Gallery is unavailable for public favorites' using errcode = 'P0002';
  end if;
  if p_photo_id is null or p_guest_session_id is null or p_favorited is null then
    raise exception 'A valid photo and server-verified guest session are required' using errcode = '22023';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'Favorite note exceeds the supported length' using errcode = '22023';
  end if;

  select * into target_gallery
  from public.galleries
  where share_token = p_share_token
    and status = 'published'
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    raise exception 'Gallery is unavailable for public favorites' using errcode = 'P0002';
  end if;
  if target_gallery.password_hash is not null and not coalesce(p_gateway_unlocked, false) then
    raise exception 'Gallery must be unlocked by the trusted server gateway' using errcode = '42501';
  end if;
  if not target_gallery.allow_favorites then
    raise exception 'Favorites are disabled for this gallery' using errcode = '42501';
  end if;
  if target_gallery.selection_status not in ('open', 'reopened') then
    raise exception 'Gallery selections are locked' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.gallery_photos gp
    join public.photos p on p.studio_id = gp.studio_id and p.id = gp.photo_id
    where gp.studio_id = target_gallery.studio_id
      and gp.gallery_id = target_gallery.id
      and gp.photo_id = p_photo_id
      and p.upload_status = 'completed'
  ) then
    raise exception 'Photo is not available in this gallery' using errcode = '22023';
  end if;

  select exists (
    select 1 from public.favorites
    where studio_id = target_gallery.studio_id
      and gallery_id = target_gallery.id
      and photo_id = p_photo_id
      and visitor_id = p_guest_session_id
  ) into was_favorited;

  if p_favorited and not was_favorited then
    select count(*) into selected_count
    from public.favorites
    where studio_id = target_gallery.studio_id
      and gallery_id = target_gallery.id
      and visitor_id = p_guest_session_id;

    if target_gallery.selection_limit is not null and selected_count >= target_gallery.selection_limit then
      raise exception 'Gallery selection limit has been reached' using errcode = '22023';
    end if;

    insert into public.favorites (
      studio_id, gallery_id, photo_id, client_key, client_session_id, visitor_id,
      client_name, client_email, note
    )
    values (
      target_gallery.studio_id, target_gallery.id, p_photo_id,
      p_guest_session_id::text, p_guest_session_id::text, p_guest_session_id,
      left(nullif(trim(p_client_name), ''), 140),
      lower(left(nullif(trim(p_client_email), ''), 160)),
      nullif(trim(p_note), '')
    )
    on conflict do nothing;

    if not exists (
      select 1 from public.favorites
      where studio_id = target_gallery.studio_id
        and gallery_id = target_gallery.id
        and photo_id = p_photo_id
        and visitor_id = p_guest_session_id
    ) then
      raise exception 'Favorite could not be recorded for this guest session' using errcode = '23505';
    end if;
  elsif not p_favorited and was_favorited then
    delete from public.favorites
    where studio_id = target_gallery.studio_id
      and gallery_id = target_gallery.id
      and photo_id = p_photo_id
      and visitor_id = p_guest_session_id;
  end if;

  select count(*) into photo_favorites
  from public.favorites
  where studio_id = target_gallery.studio_id
    and gallery_id = target_gallery.id
    and photo_id = p_photo_id;

  select count(*) into selected_count
  from public.favorites
  where studio_id = target_gallery.studio_id
    and gallery_id = target_gallery.id
    and visitor_id = p_guest_session_id;

  return jsonb_build_object(
    'favorited', p_favorited,
    'favoritesCount', photo_favorites,
    'selectedCount', selected_count,
    'selectionLimit', target_gallery.selection_limit
  );
end;
$$;

revoke all on function public.toggle_shared_gallery_favorite(text, uuid, uuid, boolean, boolean, text, text, text)
  from public, anon, authenticated;
grant execute on function public.toggle_shared_gallery_favorite(text, uuid, uuid, boolean, boolean, text, text, text)
  to service_role;

comment on function public.toggle_shared_gallery_favorite(text, uuid, uuid, boolean, boolean, text, text, text) is
  'Trusted-server-only toggle. The backend must validate the share link, gallery-bound HttpOnly session, password unlock, origin and rate limit. Gallery row locking serializes selection-limit enforcement.';

create function public.clear_shared_gallery_favorites(
  p_share_token text,
  p_guest_session_id uuid,
  p_gateway_unlocked boolean default false
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target_gallery public.galleries%rowtype;
  cleared_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Gallery favorites must use the trusted server gateway'
      using errcode = '42501';
  end if;
  if p_share_token is null or p_share_token !~ '^[0-9a-f]{32}$' or p_guest_session_id is null then
    raise exception 'A valid gallery and server-verified guest session are required' using errcode = '22023';
  end if;

  select * into target_gallery
  from public.galleries
  where share_token = p_share_token
    and status = 'published'
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    raise exception 'Gallery is unavailable for public favorites' using errcode = 'P0002';
  end if;
  if target_gallery.password_hash is not null and not coalesce(p_gateway_unlocked, false) then
    raise exception 'Gallery must be unlocked by the trusted server gateway' using errcode = '42501';
  end if;
  if not target_gallery.allow_favorites then
    raise exception 'Favorites are disabled for this gallery' using errcode = '42501';
  end if;
  if target_gallery.selection_status not in ('open', 'reopened') then
    raise exception 'Gallery selections are locked' using errcode = '42501';
  end if;

  delete from public.favorites
  where studio_id = target_gallery.studio_id
    and gallery_id = target_gallery.id
    and visitor_id = p_guest_session_id;
  get diagnostics cleared_count = row_count;
  return cleared_count;
end;
$$;

revoke all on function public.clear_shared_gallery_favorites(text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.clear_shared_gallery_favorites(text, uuid, boolean)
  to service_role;

comment on function public.clear_shared_gallery_favorites(text, uuid, boolean) is
  'Trusted-server-only clear scoped to one verified guest session. Gallery row locking serializes it with favorite toggles and submissions.';

create function public.submit_shared_gallery_favorites_v2(
  p_share_token text,
  p_photo_ids uuid[],
  p_guest_session_id uuid,
  p_client_name text default null,
  p_client_email text default null,
  p_message text default '',
  p_gateway_unlocked boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target_gallery public.galleries%rowtype;
  clean_photo_ids uuid[];
  selection_reference text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Shared gallery submissions must use the trusted server gateway'
      using errcode = '42501';
  end if;
  if p_share_token is null or p_share_token !~ '^[0-9a-f]{32}$' then
    raise exception 'Gallery is unavailable for public selection' using errcode = 'P0002';
  end if;

  select * into target_gallery
  from public.galleries
  where share_token = p_share_token
    and status = 'published'
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    raise exception 'Gallery is unavailable for public selection' using errcode = 'P0002';
  end if;
  if target_gallery.password_hash is not null and not coalesce(p_gateway_unlocked, false) then
    raise exception 'Gallery must be unlocked by the trusted server gateway' using errcode = '42501';
  end if;
  if not target_gallery.allow_favorites or not target_gallery.allow_selection then
    raise exception 'Selections are disabled for this gallery' using errcode = '42501';
  end if;
  if target_gallery.selection_status not in ('open', 'reopened') then
    raise exception 'Selections have already been submitted for this gallery' using errcode = '42501';
  end if;
  if p_guest_session_id is null then
    raise exception 'A server-verified guest session is required' using errcode = '22023';
  end if;
  if nullif(trim(p_client_name), '') is null or nullif(trim(p_client_email), '') is null then
    raise exception 'Client name and email are required' using errcode = '22023';
  end if;
  if target_gallery.client_email is not null
    and lower(trim(p_client_email)) <> lower(target_gallery.client_email)
  then
    raise exception 'The supplied email does not match this gallery recipient' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_photo_ids, '{}')) = 0 then
    raise exception 'Select at least one photo' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_photo_ids, '{}')) > 1000 then
    raise exception 'Selection exceeds the supported request size' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct selected_id), '{}')
    into clean_photo_ids
  from unnest(coalesce(p_photo_ids, '{}')) as selected(selected_id)
  where selected.selected_id is not null
    and exists (
      select 1
      from public.gallery_photos gp
      join public.photos p on p.id = gp.photo_id and p.studio_id = gp.studio_id
      where gp.gallery_id = target_gallery.id
        and gp.studio_id = target_gallery.studio_id
        and gp.photo_id = selected.selected_id
        and p.upload_status = 'completed'
    );

  if exists (
    select 1
    from unnest(coalesce(p_photo_ids, '{}')) as requested(selected_id)
    where requested.selected_id is null
      or not (requested.selected_id = any(clean_photo_ids))
  ) then
    raise exception 'Selection contains photos that are not in this gallery' using errcode = '22023';
  end if;
  if target_gallery.selection_limit is not null and cardinality(clean_photo_ids) > target_gallery.selection_limit then
    raise exception 'Selection exceeds the gallery limit' using errcode = '22023';
  end if;

  delete from public.favorites
  where studio_id = target_gallery.studio_id
    and gallery_id = target_gallery.id
    and visitor_id = p_guest_session_id;

  insert into public.favorites (
    studio_id, gallery_id, photo_id, client_key, client_session_id,
    visitor_id, client_name, client_email
  )
  select target_gallery.studio_id, target_gallery.id, selected_id,
         p_guest_session_id::text, p_guest_session_id::text, p_guest_session_id,
         left(nullif(trim(p_client_name), ''), 140),
         lower(left(nullif(trim(p_client_email), ''), 160))
  from unnest(clean_photo_ids) as selected(selected_id);

  selection_reference := gen_random_uuid()::text;
  insert into public.gallery_submissions (
    studio_id, gallery_id, visitor_id, client_session_id, client_name, client_email,
    selected_photo_ids, message, submission_reference
  )
  values (
    target_gallery.studio_id, target_gallery.id, p_guest_session_id, p_guest_session_id::text,
    left(nullif(trim(p_client_name), ''), 140),
    lower(left(nullif(trim(p_client_email), ''), 160)),
    clean_photo_ids, left(coalesce(p_message, ''), 2000), selection_reference
  );

  update public.galleries
  set selection_status = 'submitted',
      selection_submitted_at = now(),
      selection_submitted_by = left(nullif(trim(p_client_name), ''), 140),
      selection_submitted_email = lower(left(nullif(trim(p_client_email), ''), 160)),
      selection_message = left(coalesce(p_message, ''), 2000)
  where id = target_gallery.id;

  return jsonb_build_object(
    'submissionReference', selection_reference,
    'selectedPhotoIds', to_jsonb(clean_photo_ids)
  );
end;
$$;

revoke all on function public.submit_shared_gallery_favorites_v2(text, uuid[], uuid, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.submit_shared_gallery_favorites_v2(text, uuid[], uuid, text, text, text, boolean)
  to service_role;

comment on function public.submit_shared_gallery_favorites_v2(text, uuid[], uuid, text, text, text, boolean) is
  'Trusted-server-only replacement of gallery selections. The backend must verify the share token, gallery-bound HttpOnly guest session, password unlock, origin and rate limit.';

commit;
