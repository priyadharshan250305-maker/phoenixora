begin;

do $$
declare
  existing_relations text;
begin
  select string_agg(c.relname, ', ' order by c.relname)
    into existing_relations
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = any (array[
      'profiles', 'studios', 'studio_members', 'galleries', 'photos', 'favorites',
      'events', 'invoices', 'subscriptions', 'payments', 'storage_usage',
      'notifications', 'clients', 'bookings', 'folders', 'gallery_photos',
      'gallery_submissions', 'comments', 'files'
    ])
    and c.relkind in ('r', 'p', 'v', 'm', 'f');

  if existing_relations is not null then
    raise exception 'Refusing to apply PHOENIXORA schema: public relations already exist: %',
      existing_relations using errcode = '55000';
  end if;

  if to_regprocedure('public.set_updated_at()') is not null
    or to_regprocedure('public.protect_gallery_share_token()') is not null
    or to_regprocedure('public.is_studio_member(uuid)') is not null
    or to_regprocedure('public.has_studio_role(uuid,text[])') is not null
    or to_regprocedure('public.handle_new_auth_user()') is not null
    or to_regprocedure('public.sync_auth_user_profile()') is not null
    or to_regprocedure('public.get_shared_gallery(text)') is not null
    or to_regprocedure('public.submit_shared_gallery_favorites(text,uuid[],uuid,text,text,text)') is not null
  then
    raise exception 'Refusing to apply PHOENIXORA schema: a migration function already exists'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and not tgisinternal
      and tgname in ('on_auth_user_created', 'on_auth_user_updated')
  ) then
    raise exception 'Refusing to apply PHOENIXORA schema: an auth.users trigger already exists'
      using errcode = '55000';
  end if;

  if exists (select 1 from auth.users limit 1) then
    raise exception 'Refusing to apply PHOENIXORA schema: existing Supabase Auth users need an explicit profile/studio migration plan'
      using errcode = '55000';
  end if;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text,
  account_role text not null default 'studio_owner'
    check (account_role in ('studio_owner', 'studio_team', 'client')),
  is_suspended boolean not null default false,
  suspended_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.studios (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  name text not null check (char_length(name) between 2 and 140),
  slug text not null unique,
  contact_email text,
  phone text,
  address text,
  logo_url text,
  plan_id text not null default 'free'
    check (plan_id in ('free', 'starter', 'professional', 'business')),
  subscription_status text not null default 'active'
    check (subscription_status in ('active', 'trialing', 'past_due', 'grace_period', 'canceled', 'expired')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'annual')),
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  grace_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  razorpay_customer_id text,
  razorpay_subscription_id text,
  pending_plan_id text check (pending_plan_id is null or pending_plan_id in ('free', 'starter', 'professional', 'business')),
  pending_billing_cycle text check (pending_billing_cycle is null or pending_billing_cycle in ('monthly', 'annual')),
  storage_used_bytes bigint not null default 0 check (storage_used_bytes >= 0),
  storage_quota_bytes bigint not null default 2147483648 check (storage_quota_bytes >= 0),
  max_galleries integer not null default 2 check (max_galleries >= -1),
  white_label_enabled boolean not null default false,
  watermark_text text not null default '',
  brand_color text not null default '#F59E0B',
  invoice_seq integer not null default 0 check (invoice_seq >= 0),
  events_initialized boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (id, slug)
);

create table public.studio_members (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'studio_team')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, user_id)
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  name text not null,
  email text not null,
  phone text,
  company text,
  address text,
  notes text not null default '',
  tags text[] not null default '{}',
  reminders jsonb not null default '[]'::jsonb,
  total_spend numeric(12, 2) not null default 0 check (total_spend >= 0),
  last_interaction_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  event_name text not null,
  description text not null default '',
  price numeric(12, 2) check (price is null or price >= 0),
  status text not null default 'active' check (status in ('active', 'inactive')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  unique (studio_id, event_name)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id uuid,
  title text not null,
  event_type text not null default 'Shoot',
  event_date timestamptz not null,
  end_date timestamptz,
  location text not null default '',
  status text not null default 'confirmed' check (status in ('inquiry', 'confirmed', 'completed', 'canceled')),
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  foreign key (studio_id, client_id) references public.clients(studio_id, id) on delete set null (client_id)
);

create table public.galleries (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id uuid,
  client_name text,
  client_email text,
  client_phone text,
  event_type text,
  event_date timestamptz,
  title text not null check (char_length(title) between 1 and 160),
  slug text not null,
  description text not null default '',
  share_token text not null unique default replace(gen_random_uuid()::text, '-', '')
    check (share_token ~ '^[0-9a-f]{32}$'),
  cover_photo_id uuid,
  status text not null default 'published' check (status in ('draft', 'published', 'archived')),
  password_hash text,
  expires_at timestamptz,
  allow_downloads boolean not null default true,
  allow_favorites boolean not null default true,
  allow_comments boolean not null default true,
  allow_selection boolean not null default true,
  selection_limit integer check (selection_limit is null or selection_limit > 0),
  selection_status text not null default 'open' check (selection_status in ('open', 'submitted', 'reopened')),
  watermark_enabled boolean not null default false,
  white_label boolean not null default false,
  photo_count integer not null default 0 check (photo_count >= 0),
  total_size_bytes bigint not null default 0 check (total_size_bytes >= 0),
  view_count bigint not null default 0 check (view_count >= 0),
  last_accessed_at timestamptz,
  selection_submitted_at timestamptz,
  selection_submitted_by text,
  selection_submitted_email text,
  selection_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  unique (studio_id, slug),
  foreign key (studio_id, client_id) references public.clients(studio_id, id) on delete restrict
);

create table public.folders (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  gallery_id uuid,
  parent_id uuid,
  name text not null,
  path text not null default '/',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete cascade,
  foreign key (studio_id, parent_id) references public.folders(studio_id, id) on delete set null (parent_id)
);

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  folder_id uuid,
  primary_gallery_id uuid,
  uploaded_by uuid,
  filename text not null,
  original_filename text not null,
  mime_type text not null,
  file_type text not null default 'image' check (file_type in ('image', 'raw')),
  extension text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  storage_provider text not null default 'r2' check (storage_provider in ('r2', 'local')),
  storage_key text not null,
  thumbnail_key text,
  upload_status text not null default 'pending' check (upload_status in ('pending', 'completed', 'failed')),
  exif jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  unique (storage_provider, storage_key),
  foreign key (studio_id, folder_id) references public.folders(studio_id, id) on delete set null (folder_id),
  foreign key (studio_id, primary_gallery_id) references public.galleries(studio_id, id) on delete set null (primary_gallery_id),
  foreign key (studio_id, uploaded_by) references public.studio_members(studio_id, user_id) on delete set null (uploaded_by)
);

create table public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null,
  gallery_id uuid not null,
  photo_id uuid not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (gallery_id, photo_id),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete cascade,
  foreign key (studio_id, photo_id) references public.photos(studio_id, id) on delete cascade
);

alter table public.galleries
  add constraint galleries_cover_photo_same_studio_fkey
  foreign key (studio_id, cover_photo_id) references public.photos(studio_id, id) on delete set null (cover_photo_id);

create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null,
  gallery_id uuid not null,
  photo_id uuid not null,
  client_key text not null default 'guest',
  client_session_id text not null default 'guest',
  user_id uuid references public.profiles(id) on delete set null,
  visitor_id uuid,
  client_name text,
  client_email text,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (user_id is not null or visitor_id is not null),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete cascade,
  foreign key (studio_id, photo_id) references public.photos(studio_id, id) on delete cascade
);

create unique index favorites_gallery_photo_client_uidx
  on public.favorites (gallery_id, photo_id, client_key);
create index favorites_gallery_session_idx
  on public.favorites (gallery_id, client_session_id);
create unique index favorites_gallery_photo_user_uidx
  on public.favorites (gallery_id, photo_id, user_id) where user_id is not null;
create unique index favorites_gallery_photo_visitor_uidx
  on public.favorites (gallery_id, photo_id, visitor_id) where visitor_id is not null;

create table public.gallery_submissions (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null,
  gallery_id uuid not null,
  visitor_id uuid,
  client_session_id text not null default 'guest',
  client_name text not null,
  client_email text not null,
  selected_photo_ids uuid[] not null default '{}',
  message text not null default '',
  submission_status text not null default 'submitted' check (submission_status in ('submitted', 'reopened')),
  submission_reference text not null unique,
  submitted_at timestamptz not null default now(),
  reopened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete cascade
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null,
  gallery_id uuid not null,
  photo_id uuid,
  user_id uuid references public.profiles(id) on delete set null,
  visitor_id uuid,
  author_name text not null,
  author_email text,
  author_role text not null default 'client' check (author_role in ('client', 'studio')),
  body text not null check (char_length(body) between 1 and 1500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete cascade,
  foreign key (studio_id, photo_id) references public.photos(studio_id, id) on delete cascade
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  gallery_id uuid,
  photo_id uuid,
  folder_id uuid,
  uploaded_by uuid,
  original_filename text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  storage_provider text not null default 'r2' check (storage_provider in ('r2', 'local')),
  storage_key text not null,
  thumbnail_key text,
  upload_status text not null default 'completed' check (upload_status in ('pending', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  unique (storage_provider, storage_key),
  foreign key (studio_id, gallery_id) references public.galleries(studio_id, id) on delete set null (gallery_id),
  foreign key (studio_id, photo_id) references public.photos(studio_id, id) on delete set null (photo_id),
  foreign key (studio_id, folder_id) references public.folders(studio_id, id) on delete set null (folder_id),
  foreign key (studio_id, uploaded_by) references public.studio_members(studio_id, user_id) on delete set null (uploaded_by)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id uuid,
  booking_id uuid,
  event_id uuid,
  invoice_number text not null,
  studio_details jsonb not null default '{}'::jsonb,
  customer_details jsonb not null default '{}'::jsonb,
  event_name text,
  invoice_date timestamptz not null default now(),
  event_date timestamptz,
  service_description text not null default '',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(12, 2) not null default 0 check (subtotal >= 0),
  tax numeric(12, 2) not null default 0 check (tax >= 0),
  total numeric(12, 2) not null default 0 check (total >= 0),
  total_amount numeric(12, 2) not null default 0 check (total_amount >= 0),
  advance_amount numeric(12, 2) not null default 0 check (advance_amount >= 0),
  balance_amount numeric(12, 2) not null default 0 check (balance_amount >= 0),
  currency text not null default 'INR',
  status text not null default 'sent' check (status in ('draft', 'sent', 'paid', 'overdue', 'canceled')),
  payment_status text not null default 'unpaid' check (payment_status in ('paid', 'partially_paid', 'unpaid')),
  payment_terms text not null default '',
  due_date timestamptz,
  paid_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  unique (studio_id, invoice_number),
  foreign key (studio_id, client_id) references public.clients(studio_id, id) on delete set null (client_id),
  foreign key (studio_id, booking_id) references public.bookings(studio_id, id) on delete set null (booking_id),
  foreign key (studio_id, event_id) references public.events(studio_id, id) on delete set null (event_id)
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null unique references public.studios(id) on delete cascade,
  plan_id text not null default 'free' check (plan_id in ('free', 'starter', 'professional', 'business')),
  status text not null default 'active'
    check (status in ('active', 'trialing', 'past_due', 'grace_period', 'canceled', 'expired')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'annual')),
  razorpay_subscription_id text unique,
  razorpay_customer_id text,
  razorpay_plan_id text,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  grace_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  pending_plan_id text check (pending_plan_id is null or pending_plan_id in ('free', 'starter', 'professional', 'business')),
  pending_billing_cycle text check (pending_billing_cycle is null or pending_billing_cycle in ('monthly', 'annual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  subscription_id uuid,
  invoice_id uuid,
  user_id uuid references public.profiles(id) on delete set null,
  provider text not null default 'razorpay',
  payment_id text,
  provider_payment_id text,
  provider_order_id text,
  provider_subscription_id text,
  provider_event_id text,
  provider_signature text,
  type text not null default 'subscription' check (type in ('subscription', 'invoice')),
  plan_id text check (plan_id is null or plan_id in ('free', 'starter', 'professional', 'business')),
  billing_cycle text check (billing_cycle is null or billing_cycle in ('monthly', 'annual')),
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'INR',
  status text not null check (status in ('created', 'authorized', 'captured', 'failed', 'refunded')),
  payment_method text,
  invoice_number text,
  paid_at timestamptz,
  verified_at timestamptz,
  failure_reason text,
  metadata jsonb not null default '{}'::jsonb,
  provider_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id),
  foreign key (studio_id, subscription_id) references public.subscriptions(studio_id, id) on delete set null (subscription_id),
  foreign key (studio_id, invoice_id) references public.invoices(studio_id, id) on delete set null (invoice_id)
);

create table public.storage_usage (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null unique references public.studios(id) on delete cascade,
  total_quota bigint not null default 2147483648 check (total_quota >= 0),
  used_storage bigint not null default 0 check (used_storage >= 0),
  reserved_storage bigint not null default 0 check (reserved_storage >= 0),
  remaining_storage bigint generated always as (greatest(total_quota - used_storage - reserved_storage, 0)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid references public.studios(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null default '',
  link text,
  is_read boolean not null default false,
  read_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (studio_id is not null or user_id is not null),
  foreign key (studio_id, user_id) references public.studio_members(studio_id, user_id) on delete set null (studio_id)
);

create index studio_members_user_idx on public.studio_members (user_id, studio_id);
create unique index profiles_email_uidx on public.profiles (lower(email));
create index studios_owner_idx on public.studios (owner_id);
create index clients_studio_created_idx on public.clients (studio_id, created_at desc);
create index events_studio_status_idx on public.events (studio_id, status);
create index bookings_studio_event_date_idx on public.bookings (studio_id, event_date);
create index galleries_studio_created_idx on public.galleries (studio_id, created_at desc);
create index galleries_studio_status_idx on public.galleries (studio_id, status);
create index folders_studio_parent_idx on public.folders (studio_id, parent_id);
create index photos_studio_created_idx on public.photos (studio_id, created_at desc);
create index photos_studio_status_idx on public.photos (studio_id, upload_status, created_at desc);
create index gallery_photos_studio_gallery_idx on public.gallery_photos (studio_id, gallery_id, sort_order);
create index favorites_studio_gallery_idx on public.favorites (studio_id, gallery_id, created_at);
create index submissions_studio_gallery_idx on public.gallery_submissions (studio_id, gallery_id, submitted_at desc);
create index comments_studio_gallery_idx on public.comments (studio_id, gallery_id, created_at);
create index invoices_studio_date_idx on public.invoices (studio_id, invoice_date desc);
create index invoices_studio_payment_status_idx on public.invoices (studio_id, payment_status);
create index payments_studio_created_idx on public.payments (studio_id, created_at desc);
create index notifications_user_created_idx on public.notifications (user_id, created_at desc);

comment on table public.profiles is
  'Public profile fields for auth.users; account_role and suspension fields are not user-editable.';
comment on column public.profiles.account_role is
  'Tenant role only; platform Super Admin authorization remains separate in the trusted backend.';
comment on table public.studios is
  'Tenant root. Studio records are visible only to members; billing provider identifiers are not granted to clients.';
comment on table public.studio_members is
  'Maps authenticated profiles to studios and their tenant-scoped roles.';
comment on table public.clients is
  'Studio-owned CRM contacts, reminders, tags, and spend summaries.';
comment on table public.events is
  'Studio-specific event types and pricing.';
comment on table public.bookings is
  'Studio calendar bookings linked to an optional CRM client.';
comment on table public.galleries is
  'Private studio gallery settings and high-entropy public share capability token.';
comment on table public.folders is
  'Studio-owned photo library folders, optionally scoped to a gallery.';
comment on table public.photos is
  'Photo metadata only; original files and thumbnails remain in private object storage.';
comment on table public.gallery_photos is
  'Tenant-checked many-to-many links between photo metadata and galleries.';
comment on table public.favorites is
  'Client selections associated with a gallery/photo and authenticated user or private visitor id.';
comment on table public.gallery_submissions is
  'Submitted client selections and their reopenable studio review status.';
comment on table public.comments is
  'Gallery/photo comments retained for studio-side review.';
comment on table public.files is
  'Studio file metadata and private object-storage references; no binary content is stored here.';
comment on table public.invoices is
  'Studio invoices linked to optional clients, bookings, and event types.';
comment on table public.subscriptions is
  'One subscription record per studio; provider identifiers are owner/backend-only.';
comment on table public.payments is
  'Payment ledger; provider references and raw payload are excluded from authenticated client column grants.';
comment on table public.storage_usage is
  'Per-studio quota, used bytes, reservations, and calculated remaining capacity.';
comment on table public.notifications is
  'User-targeted or studio-associated notifications; recipients can only access their own rows.';

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create function public.protect_gallery_share_token()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'INSERT' then
    new.share_token := replace(gen_random_uuid()::text, '-', '');
  elsif new.share_token is distinct from old.share_token then
    raise exception 'Gallery share tokens are system managed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger galleries_protect_share_token
  before insert or update of share_token on public.galleries
  for each row execute function public.protect_gallery_share_token();

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles', 'studios', 'studio_members', 'clients', 'events', 'bookings',
    'galleries', 'folders', 'photos', 'favorites', 'gallery_submissions', 'comments', 'files',
    'invoices', 'subscriptions', 'payments', 'storage_usage', 'notifications'
  ]
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      table_name
    );
  end loop;
end;
$$;

create function public.is_studio_member(target_studio_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from public.studio_members sm
    where sm.studio_id = target_studio_id
      and sm.user_id = (select auth.uid())
      and exists (
        select 1
        from public.profiles p
        where p.id = sm.user_id and p.is_suspended = false
      )
  );
$$;

create function public.has_studio_role(target_studio_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from public.studio_members sm
    where sm.studio_id = target_studio_id
      and sm.user_id = (select auth.uid())
      and sm.role = any (allowed_roles)
      and exists (
        select 1
        from public.profiles p
        where p.id = sm.user_id and p.is_suspended = false
      )
  );
$$;

create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  new_studio_id uuid;
  requested_name text;
  studio_name text;
  studio_slug text;
begin
  requested_name := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');
  studio_name := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'studio_name'), ''), 'My Studio'), 140);
  studio_slug := trim(both '-' from regexp_replace(lower(studio_name), '[^a-z0-9]+', '-', 'g'));
  studio_slug := coalesce(nullif(studio_slug, ''), 'studio') || '-' || substr(replace(new.id::text, '-', ''), 1, 8);

  insert into public.profiles (id, email, full_name, account_role)
  values (new.id, coalesce(new.email, ''), coalesce(requested_name, ''), 'studio_owner')
  on conflict (id) do nothing;

  insert into public.studios (owner_id, name, slug, contact_email)
  values (new.id, studio_name, studio_slug, new.email)
  returning id into new_studio_id;

  insert into public.studio_members (studio_id, user_id, role)
  values (new_studio_id, new.id, 'owner');

  insert into public.subscriptions (studio_id) values (new_studio_id);
  insert into public.storage_usage (studio_id) values (new_studio_id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create function public.sync_auth_user_profile()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update public.profiles
  set email = coalesce(new.email, ''),
      full_name = coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), full_name)
  where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_updated
  after update of email, raw_user_meta_data on auth.users
  for each row execute function public.sync_auth_user_profile();

create function public.get_shared_gallery(p_share_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Shared gallery access must use the trusted server gateway'
      using errcode = '42501';
  end if;
  if p_share_token is null or p_share_token !~ '^[0-9a-f]{32}$' then
    return null;
  end if;

  select jsonb_build_object(
    'gallery', jsonb_build_object(
      'id', g.id,
      'title', g.title,
      'description', g.description,
      'status', g.status,
      'expiresAt', g.expires_at,
      'passwordProtected', g.password_hash is not null,
      'allowFavorites', g.allow_favorites,
      'allowComments', g.allow_comments,
      'allowSelection', g.allow_selection,
      'selectionLimit', g.selection_limit,
      'watermarkEnabled', g.watermark_enabled,
      'photoCount', g.photo_count
    ),
    'photos', case
      when g.password_hash is not null then '[]'::jsonb
      else coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'filename', p.original_filename,
            'mimeType', p.mime_type,
            'fileType', p.file_type,
            'sizeBytes', p.size_bytes,
            'width', p.width,
            'height', p.height,
            'sortOrder', gp.sort_order
          ) order by gp.sort_order, p.created_at
        ) filter (where p.id is not null),
        '[]'::jsonb
      )
    end
  )
  into result
  from public.galleries g
  left join public.gallery_photos gp on gp.studio_id = g.studio_id and gp.gallery_id = g.id
  left join public.photos p on p.studio_id = g.studio_id and p.id = gp.photo_id and p.upload_status = 'completed'
  where g.share_token = p_share_token
    and g.status = 'published'
    and (g.expires_at is null or g.expires_at > now())
  group by g.id;

  return result;
end;
$$;

create function public.submit_shared_gallery_favorites(
  p_share_token text,
  p_photo_ids uuid[],
  p_guest_session_id uuid,
  p_client_name text default null,
  p_client_email text default null,
  p_message text default ''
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

  if not found or target_gallery.password_hash is not null then
    raise exception 'Gallery is unavailable for public selection' using errcode = 'P0002';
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
    select 1 from public.gallery_photos gp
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

comment on function public.get_shared_gallery(text) is
  'Trusted-server-only RPC. The backend must validate the share link and apply public request limits.';
comment on function public.submit_shared_gallery_favorites(text, uuid[], uuid, text, text, text) is
  'Trusted-server-only RPC. The backend must derive p_guest_session_id from a verified, gallery-bound HttpOnly guest session; changes are serialized by locking the target gallery row.';

alter table public.profiles enable row level security;
alter table public.studios enable row level security;
alter table public.studio_members enable row level security;
alter table public.clients enable row level security;
alter table public.events enable row level security;
alter table public.bookings enable row level security;
alter table public.galleries enable row level security;
alter table public.folders enable row level security;
alter table public.photos enable row level security;
alter table public.gallery_photos enable row level security;
alter table public.favorites enable row level security;
alter table public.gallery_submissions enable row level security;
alter table public.comments enable row level security;
alter table public.files enable row level security;
alter table public.invoices enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.storage_usage enable row level security;
alter table public.notifications enable row level security;

create policy profiles_read_self on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_self on public.profiles
  for update to authenticated using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy studios_read_members on public.studios
  for select to authenticated using (public.is_studio_member(id));
create policy studios_update_owner on public.studios
  for update to authenticated using (public.has_studio_role(id, array['owner']))
  with check (public.has_studio_role(id, array['owner']));

create policy studio_members_read_member on public.studio_members
  for select to authenticated using (public.is_studio_member(studio_id) or user_id = (select auth.uid()));
create policy studio_members_owner_insert_team on public.studio_members
  for insert to authenticated with check (
    public.has_studio_role(studio_id, array['owner']) and role = 'studio_team'
  );
create policy studio_members_owner_update_team on public.studio_members
  for update to authenticated using (
    public.has_studio_role(studio_id, array['owner']) and role = 'studio_team'
  )
  with check (public.has_studio_role(studio_id, array['owner']) and role = 'studio_team');
create policy studio_members_owner_or_self_delete on public.studio_members
  for delete to authenticated using (
    (public.has_studio_role(studio_id, array['owner']) and role <> 'owner')
    or (user_id = (select auth.uid()) and role <> 'owner')
  );

create policy clients_tenant_access on public.clients
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy events_tenant_access on public.events
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy bookings_tenant_access on public.bookings
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy galleries_tenant_access on public.galleries
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy folders_tenant_access on public.folders
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy photos_tenant_access on public.photos
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy gallery_photos_tenant_access on public.gallery_photos
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy favorites_tenant_read on public.favorites
  for select to authenticated using (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy favorites_tenant_manage on public.favorites
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy submissions_tenant_read on public.gallery_submissions
  for select to authenticated using (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy submissions_owner_update on public.gallery_submissions
  for update to authenticated using (public.has_studio_role(studio_id, array['owner']))
  with check (public.has_studio_role(studio_id, array['owner']));
create policy comments_tenant_access on public.comments
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy files_tenant_access on public.files
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy invoices_tenant_access on public.invoices
  for all to authenticated
  using (public.has_studio_role(studio_id, array['owner', 'studio_team']))
  with check (public.has_studio_role(studio_id, array['owner', 'studio_team']));
create policy subscriptions_tenant_read on public.subscriptions
  for select to authenticated using (public.has_studio_role(studio_id, array['owner']));
create policy payments_tenant_read on public.payments
  for select to authenticated using (public.has_studio_role(studio_id, array['owner']));
create policy storage_usage_tenant_read on public.storage_usage
  for select to authenticated using (public.is_studio_member(studio_id));
create policy notifications_recipient_access on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_recipient_update on public.notifications
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.profiles, public.studios, public.studio_members, public.clients,
  public.events, public.bookings, public.galleries, public.folders, public.photos,
  public.gallery_photos, public.favorites, public.gallery_submissions, public.comments,
  public.files, public.invoices, public.subscriptions, public.payments,
  public.storage_usage, public.notifications from public, anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name, avatar_url, updated_at) on public.profiles to authenticated;
grant select (
  id, name, slug, contact_email, phone, address, logo_url, plan_id,
  subscription_status, billing_cycle, current_period_start, current_period_end,
  grace_period_end, cancel_at_period_end, canceled_at, pending_plan_id,
  pending_billing_cycle, storage_used_bytes, storage_quota_bytes, max_galleries,
  white_label_enabled, watermark_text, brand_color, invoice_seq, events_initialized,
  created_at, updated_at
) on public.studios to authenticated;
grant update (
  name, contact_email, phone, address, logo_url, white_label_enabled,
  watermark_text, brand_color, updated_at
) on public.studios to authenticated;
grant select, insert, update, delete on public.studio_members, public.clients,
  public.events, public.bookings, public.folders, public.photos,
  public.gallery_photos, public.favorites, public.comments, public.files, public.invoices to authenticated;
grant select (
  id, studio_id, client_id, client_name, client_email, client_phone, event_type,
  event_date, title, slug, description, share_token, cover_photo_id, status,
  expires_at, allow_downloads, allow_favorites, allow_comments, allow_selection,
  selection_limit, selection_status, watermark_enabled, white_label, photo_count,
  total_size_bytes, view_count, last_accessed_at, selection_submitted_at,
  selection_submitted_by, selection_submitted_email, selection_message,
  created_at, updated_at
) on public.galleries to authenticated;
grant insert (
  studio_id, client_id, client_name, client_email, client_phone, event_type,
  event_date, title, slug, description, cover_photo_id, status, expires_at,
  allow_downloads, allow_favorites, allow_comments, allow_selection,
  selection_limit, selection_status, watermark_enabled, white_label
) on public.galleries to authenticated;
grant update (
  client_id, client_name, client_email, client_phone, event_type, event_date,
  title, slug, description, cover_photo_id, status, expires_at, allow_downloads,
  allow_favorites, allow_comments, allow_selection, selection_limit,
  selection_status, watermark_enabled, white_label, photo_count, total_size_bytes,
  view_count, last_accessed_at, selection_submitted_at, selection_submitted_by,
  selection_submitted_email, selection_message
) on public.galleries to authenticated;
grant delete on public.galleries to authenticated;
grant select on public.gallery_submissions to authenticated;
grant update (submission_status, reopened_at) on public.gallery_submissions to authenticated;
grant select (
  id, studio_id, plan_id, status, billing_cycle, current_period_start,
  current_period_end, grace_period_end, cancel_at_period_end, canceled_at,
  pending_plan_id, pending_billing_cycle, created_at, updated_at
) on public.subscriptions to authenticated;
grant select (
  id, studio_id, type, plan_id, billing_cycle, amount, currency, status,
  paid_at, payment_method, invoice_number, created_at, updated_at
) on public.payments to authenticated;
grant select on public.storage_usage to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at, updated_at) on public.notifications to authenticated;

grant usage on schema public to anon, authenticated, service_role;
grant all on public.profiles, public.studios, public.studio_members, public.clients,
  public.events, public.bookings, public.galleries, public.folders, public.photos,
  public.gallery_photos, public.favorites, public.gallery_submissions, public.comments,
  public.files, public.invoices, public.subscriptions, public.payments,
  public.storage_usage, public.notifications to service_role;
grant execute on function public.get_shared_gallery(text) to service_role;
grant execute on function public.submit_shared_gallery_favorites(text, uuid[], uuid, text, text, text)
  to service_role;
grant execute on function public.is_studio_member(uuid),
  public.has_studio_role(uuid, text[]) to authenticated;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.sync_auth_user_profile() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.protect_gallery_share_token() from public, anon, authenticated;
revoke all on function public.is_studio_member(uuid),
  public.has_studio_role(uuid, text[]) from public, anon;
revoke all on function public.get_shared_gallery(text) from public, anon, authenticated;
revoke all on function public.submit_shared_gallery_favorites(text, uuid[], uuid, text, text, text)
  from public, anon, authenticated;

commit;
