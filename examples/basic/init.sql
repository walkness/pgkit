create role app_anonymous nologin;
create role app_user nologin;
grant app_anonymous, app_user to postgres;

create schema app;
grant usage on schema app to app_anonymous, app_user;

create table app.profile (
  user_id uuid primary key,
  display_name text not null
);

alter table app.profile enable row level security;
grant select on app.profile to app_anonymous;
grant select, insert, update on app.profile to app_user;

create policy profile_owner on app.profile
  for all to app_user
  using (user_id = nullif(current_setting('pgkit.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('pgkit.user_id', true), '')::uuid);
