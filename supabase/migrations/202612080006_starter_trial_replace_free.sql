-- Replace Free plan defaults with automatic 10-Day Starter Plan Trial on new Studio Owner signup
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_role text;
  resolved_role public.account_role;
  resolved_name text;
  resolved_phone text;
  resolved_username text;
  resolved_studio_name text;
  studio_slug_base text;
  new_studio_id uuid;
  trial_start timestamptz;
  trial_end timestamptz;
begin
  requested_role := coalesce(new.raw_user_meta_data ->> 'account_role', 'client');

  if requested_role = 'studio_owner' then
    resolved_role := 'studio_owner';
  else
    resolved_role := 'client';
  end if;

  resolved_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'user@phoenixora.local'), '@', 1)
  );
  resolved_phone := nullif(trim(new.raw_user_meta_data ->> 'phone'), '');
  resolved_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');

  insert into public.profiles (id, email, full_name, phone, username, account_role)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    resolved_name,
    resolved_phone,
    resolved_username,
    resolved_role
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
        phone = coalesce(public.profiles.phone, excluded.phone),
        username = coalesce(public.profiles.username, excluded.username);

  if resolved_role = 'studio_owner' then
    trial_start := coalesce(new.created_at, now());
    trial_end := trial_start + interval '10 days';

    resolved_studio_name := coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'studio_name'), ''),
      split_part(resolved_name, ' ', 1) || '''s Studio'
    );
    studio_slug_base := regexp_replace(lower(resolved_studio_name), '[^a-z0-9]+', '-', 'g');
    studio_slug_base := trim(both '-' from studio_slug_base);
    if studio_slug_base = '' then
      studio_slug_base := 'studio';
    end if;

    insert into public.studios (
      owner_id,
      name,
      slug,
      contact_email,
      plan_id,
      subscription_status,
      billing_cycle,
      storage_used_bytes,
      storage_quota_bytes,
      max_galleries
    )
    values (
      new.id,
      resolved_studio_name,
      studio_slug_base || '-' || substr(replace(new.id::text, '-', ''), 1, 8),
      lower(coalesce(new.email, '')),
      'starter',
      'trialing',
      'monthly',
      0,
      26843545600,
      10
    )
    returning id into new_studio_id;

    insert into public.studio_members (studio_id, user_id, role)
    values (new_studio_id, new.id, 'owner')
    on conflict (studio_id, user_id) do nothing;

    insert into public.subscriptions (
      studio_id,
      plan_id,
      status,
      billing_cycle,
      current_period_start,
      current_period_end
    )
    values (
      new_studio_id,
      'starter',
      'trialing',
      'monthly',
      trial_start,
      trial_end
    )
    on conflict (studio_id) do nothing;

    insert into public.storage_usage (studio_id, total_quota, used_storage, reserved_storage)
    values (new_studio_id, 26843545600, 0, 0)
    on conflict (studio_id) do nothing;
  end if;

  return new;
end;
$$;
