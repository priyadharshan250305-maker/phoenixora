begin;

alter table public.profiles
  drop constraint if exists profiles_account_role_check;

alter table public.profiles
  add constraint profiles_account_role_check
  check (account_role in ('super_admin', 'studio_owner', 'studio_team', 'client'));

update public.profiles
set account_role = 'super_admin'
where id = '7569b234-59f0-454b-b04c-97aff56df07b'
  and lower(email) = 'priyadharshan250305@gmail.com';

commit;
