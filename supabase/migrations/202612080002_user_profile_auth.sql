begin;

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
revoke all (
  id,
  email,
  full_name,
  avatar_url,
  account_role,
  is_suspended,
  suspended_reason,
  phone_number,
  personal_details,
  created_at,
  updated_at
) on public.profiles from public, anon, authenticated;
grant select (
  id,
  email,
  full_name,
  phone_number,
  created_at,
  updated_at
) on public.profiles to authenticated;
grant update (
  full_name,
  phone_number
) on public.profiles to authenticated;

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
    phone_number
  )
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), ''),
    nullif(trim(new.raw_user_meta_data ->> 'phone_number'), '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.touch_profile_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.touch_profile_updated_at() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.profiles'::regclass
      and not tgisinternal
      and tgname in ('set_updated_at', 'profiles_touch_updated_at')
  ) then
    create trigger profiles_touch_updated_at
      before update on public.profiles
      for each row execute function public.touch_profile_updated_at();
  end if;
end;
$$;

commit;
