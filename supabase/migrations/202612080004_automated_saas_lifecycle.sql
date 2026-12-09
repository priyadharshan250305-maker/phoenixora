begin;

alter table public.profiles
  add column if not exists username text;

create unique index if not exists profiles_username_uidx
  on public.profiles (lower(username))
  where username is not null and btrim(username) <> '';

revoke all on public.profiles from public, anon, authenticated;
grant select (
  id,
  email,
  full_name,
  username,
  phone_number,
  created_at,
  updated_at
) on public.profiles to authenticated;
grant update (
  full_name,
  username,
  phone_number
) on public.profiles to authenticated;

create table if not exists public.subscription_plans (
  id text primary key check (id in ('free', 'starter', 'professional', 'business')),
  name text not null,
  tagline text not null default '',
  monthly_price_inr integer not null check (monthly_price_inr >= 0),
  annual_price_inr integer not null check (annual_price_inr >= 0),
  storage_quota_bytes bigint not null check (storage_quota_bytes >= 0),
  max_galleries integer not null check (max_galleries >= -1),
  features jsonb not null default '[]'::jsonb,
  capabilities jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.subscription_plans (
  id, name, tagline, monthly_price_inr, annual_price_inr, storage_quota_bytes, max_galleries, features, capabilities
)
values
  (
    'free',
    'Free',
    'Get started with client sharing and cloud backups',
    0,
    0,
    2147483648,
    2,
    '["2 GB Cloud Storage","Up to 2 Client Galleries","Basic Photo Sharing","Standard Support"]'::jsonb,
    '{"photoSelection":true,"zipDownloads":true,"customWatermark":false,"analytics":false,"passwordProtection":false,"teamMembers":false,"whiteLabelGalleries":false,"advancedAnalytics":false,"prioritySupport":false}'::jsonb
  ),
  (
    'starter',
    'Starter',
    'For solo photographers delivering polished client galleries',
    149,
    1490,
    26843545600,
    10,
    '["25 GB Cloud Storage","Up to 10 Client Galleries","Client Photo Selection","ZIP Archive Downloads"]'::jsonb,
    '{"photoSelection":true,"zipDownloads":true,"customWatermark":false,"analytics":false,"passwordProtection":false,"teamMembers":false,"whiteLabelGalleries":false,"advancedAnalytics":false,"prioritySupport":false}'::jsonb
  ),
  (
    'professional',
    'Professional',
    'Built for growing studios with brand protection & analytics',
    399,
    3990,
    107374182400,
    -1,
    '["100 GB Cloud Storage","Unlimited Client Galleries","Custom Watermarking","Gallery Analytics","Password-Protected Galleries"]'::jsonb,
    '{"photoSelection":true,"zipDownloads":true,"customWatermark":true,"analytics":true,"passwordProtection":true,"teamMembers":false,"whiteLabelGalleries":false,"advancedAnalytics":false,"prioritySupport":false}'::jsonb
  ),
  (
    'business',
    'Business',
    'Full studio suite with team seats, white-label & priority care',
    799,
    7990,
    322122547200,
    -1,
    '["300 GB Cloud Storage","Unlimited Client Galleries","Studio Team Members","White-Label Client Portals","Advanced Revenue & Storage Analytics","Priority Support"]'::jsonb,
    '{"photoSelection":true,"zipDownloads":true,"customWatermark":true,"analytics":true,"passwordProtection":true,"teamMembers":true,"whiteLabelGalleries":true,"advancedAnalytics":true,"prioritySupport":true}'::jsonb
  )
on conflict (id) do update set
  name = excluded.name,
  tagline = excluded.tagline,
  monthly_price_inr = excluded.monthly_price_inr,
  annual_price_inr = excluded.annual_price_inr,
  storage_quota_bytes = excluded.storage_quota_bytes,
  max_galleries = excluded.max_galleries,
  features = excluded.features,
  capabilities = excluded.capabilities,
  updated_at = now();

create table if not exists public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  event_type text not null,
  provider_event_id text unique,
  plan_id text check (plan_id is null or plan_id in ('free', 'starter', 'professional', 'business')),
  status text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists subscription_events_studio_created_idx
  on public.subscription_events (studio_id, created_at desc);

alter table public.subscription_plans enable row level security;
alter table public.subscription_events enable row level security;

drop policy if exists subscription_plans_read_all on public.subscription_plans;
create policy subscription_plans_read_all on public.subscription_plans
  for select to anon, authenticated
  using (is_active = true);

drop policy if exists subscription_events_read_member on public.subscription_events;
create policy subscription_events_read_member on public.subscription_events
  for select to authenticated
  using (
    exists (
      select 1
      from public.studio_members sm
      where sm.studio_id = subscription_events.studio_id
        and sm.user_id = (select auth.uid())
    )
  );

revoke all on public.subscription_plans from public, anon, authenticated;
grant select on public.subscription_plans to anon, authenticated;
grant all on public.subscription_plans to service_role;

revoke all on public.subscription_events from public, anon, authenticated;
grant select on public.subscription_events to authenticated;
grant all on public.subscription_events to service_role;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  new_studio_id uuid;
  requested_name text;
  requested_phone text;
  requested_username text;
  studio_name text;
  studio_slug text;
begin
  requested_name := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), '');
  requested_phone := nullif(btrim(new.raw_user_meta_data ->> 'phone_number'), '');
  requested_username := nullif(
    regexp_replace(lower(coalesce(new.raw_user_meta_data ->> 'username', '')), '[^a-z0-9_.-]+', '', 'g'),
    ''
  );

  insert into public.profiles (
    id,
    email,
    full_name,
    username,
    phone_number,
    account_role
  )
  values (
    new.id,
    coalesce(new.email, ''),
    requested_name,
    requested_username,
    requested_phone,
    'studio_owner'
  )
  on conflict (id) do nothing;

  select s.id into new_studio_id
  from public.studios s
  where s.owner_id = new.id
  limit 1;

  if new_studio_id is null then
    studio_name := left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'studio_name'), ''),
        case when requested_name <> '' then split_part(requested_name, ' ', 1) || '''s Studio' else 'My Studio' end
      ),
      140
    );
    studio_slug := btrim(both '-' from regexp_replace(lower(studio_name), '[^a-z0-9]+', '-', 'g'));
    studio_slug := coalesce(nullif(studio_slug, ''), 'studio') || '-' || substr(replace(new.id::text, '-', ''), 1, 8);

    insert into public.studios (
      owner_id,
      name,
      slug,
      contact_email,
      phone,
      plan_id,
      subscription_status,
      billing_cycle,
      storage_used_bytes,
      storage_quota_bytes,
      max_galleries
    )
    values (
      new.id,
      studio_name,
      studio_slug,
      coalesce(new.email, ''),
      requested_phone,
      'free',
      'active',
      'monthly',
      0,
      2147483648,
      2
    )
    returning id into new_studio_id;

    insert into public.studio_members (studio_id, user_id, role)
    values (new_studio_id, new.id, 'owner')
    on conflict (studio_id, user_id) do nothing;

    insert into public.subscriptions (studio_id, plan_id, status, billing_cycle)
    values (new_studio_id, 'free', 'active', 'monthly')
    on conflict (studio_id) do nothing;

    insert into public.storage_usage (studio_id, total_quota, used_storage, reserved_storage)
    values (new_studio_id, 2147483648, 0, 0)
    on conflict (studio_id) do nothing;

    insert into public.subscription_events (studio_id, event_type, plan_id, status, payload)
    values (
      new_studio_id,
      'subscription.initialized',
      'free',
      'active',
      jsonb_build_object('source', 'signup_trigger')
    );
  end if;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

commit;
