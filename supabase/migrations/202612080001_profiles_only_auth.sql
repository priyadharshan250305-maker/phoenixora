begin;

alter table public.profiles
  add column if not exists phone_number text,
  add column if not exists personal_details text;
alter table public.profiles
  alter column account_role set default 'client';

comment on column public.profiles.phone_number is
  'Optional phone number provided by the account owner.';
comment on column public.profiles.personal_details is
  'Optional personal details provided by the account owner.';

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into public.profiles (
    id,
    email,
    full_name,
    account_role
  )
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), ''),
    'client'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

alter table public.profiles enable row level security;

drop policy if exists profiles_read_self on public.profiles;
create policy profiles_read_self on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke all on public.profiles from public, anon, authenticated;
grant select (
  id,
  email,
  full_name,
  phone_number,
  personal_details,
  created_at,
  updated_at
) on public.profiles to authenticated;
grant update (
  full_name,
  phone_number,
  personal_details
) on public.profiles to authenticated;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

commit;
