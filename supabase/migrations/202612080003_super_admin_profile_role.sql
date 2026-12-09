begin;

do $$
declare
  role_constraint_name text;
  role_constraint_definition text;
  role_values text[];
begin
  select conname, pg_get_constraintdef(oid)
    into role_constraint_name, role_constraint_definition
  from pg_constraint
  where conrelid = 'public.profiles'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%account_role%';

  if role_constraint_name is null then
    raise exception 'Expected one account_role check constraint on public.profiles; none was found.';
  end if;

  if exists (
    select 1
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%account_role%'
      and conname <> role_constraint_name
  ) then
    raise exception 'Expected exactly one account_role check constraint on public.profiles; multiple were found.';
  end if;

  select array_agg(value[1] order by value[1])
    into role_values
  from regexp_matches(role_constraint_definition, '''([^'']+)''', 'g') as value;

  if role_values = array['client', 'studio_owner', 'studio_team']::text[] then
    execute format(
      'alter table public.profiles drop constraint %I',
      role_constraint_name
    );
    alter table public.profiles
      add constraint profiles_account_role_check
      check (account_role in ('studio_owner', 'studio_team', 'client', 'super_admin'));
  elsif role_values is distinct from array['client', 'studio_owner', 'studio_team', 'super_admin']::text[] then
    raise exception 'Unexpected public.profiles account_role constraint definition: %', role_constraint_definition;
  end if;
end;
$$;

grant select (account_role, is_suspended) on public.profiles to authenticated;
revoke update on public.profiles from public, anon, authenticated;
revoke update (account_role) on public.profiles from public, anon, authenticated;
grant update (full_name, phone_number) on public.profiles to authenticated;

commit;
