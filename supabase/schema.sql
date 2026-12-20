-- =====================================================================
-- Parking dashboard: Supabase schema
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run again: tables use IF NOT EXISTS, functions use
-- CREATE OR REPLACE, policies are dropped and recreated, and seed rows use
-- ON CONFLICT DO NOTHING.
--
-- Before running, edit the two domain lists in section 1 (app_config) if
-- your Google Workspace domains are not unimap.edu.my.
--
-- Who writes what:
--   browser (anon key + RLS) .. calendar, corrections, accounts, role grants,
--                               notifications, lot capacity (admin)
--   /api/ingest on Vercel ...... gate_events + lot heartbeat, via ingest_board()
--   model-server ............... ai_forecast, forecast_hourly, occupancy_hourly
--   (the last two use the service-role key, which bypasses RLS)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Config: which email domains get which role on first sign-in
-- ---------------------------------------------------------------------
create table if not exists public.app_config (
  id               int primary key default 1 check (id = 1),
  staff_domains    text[] not null default '{}',   -- first sign-in becomes 'officer'
  student_domains  text[] not null default '{}',   -- first sign-in becomes 'student'
  updated_at       timestamptz not null default now()
);

insert into public.app_config (id, staff_domains, student_domains)
values (1, array['unimap.edu.my'], array['studentmail.unimap.edu.my'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------

-- One row per car park. The dashboard reads VITE_LOT_ID (default 'main').
create table if not exists public.lot (
  id          text primary key default 'main',
  lot_name    text not null default 'Main car park',
  capacity    int  not null default 120 check (capacity > 0),
  occupied    int  not null default 0   check (occupied >= 0),
  zones       jsonb not null default '[]'::jsonb,  -- [{id, occupied, capacity}] from the ESP32
  last_seen   timestamptz,                         -- last /api/ingest heartbeat
  uptime_ms   bigint,
  updated_at  timestamptz not null default now()
);

create table if not exists public.gate_events (
  id         bigint generated always as identity primary key,
  lot_id     text not null default 'main' references public.lot(id) on delete cascade,
  direction  text not null check (direction in ('in', 'out')),
  gate       text,
  zone       text,
  source     text not null default 'sensor' check (source in ('sensor', 'manual')),
  ts         timestamptz not null default now()
);
create index if not exists gate_events_lot_ts on public.gate_events (lot_id, ts desc);

create table if not exists public.corrections (
  id          text primary key,
  lot_id      text not null default 'main' references public.lot(id) on delete cascade,
  ts          timestamptz not null default now(),
  operator    text,
  previous    int not null,
  next        int not null check (next >= 0),
  reason      text,
  created_by  uuid default auth.uid()
);
create index if not exists corrections_lot_ts on public.corrections (lot_id, ts);

-- kind: semester | exam | break | holiday | event
-- The model server also reads this table (see model-server/README.md):
--   kind 'holiday'          -> public holiday (title matched to trained holiday names)
--   kind 'break'            -> school holiday
--   kind 'event'            -> festival / sale event (title matched to trained event names)
--   title contains Ramadan  -> Ramadan
create table if not exists public.calendar_events (
  id          text primary key,
  title       text not null,
  start_date  date not null,
  end_date    date not null,
  kind        text not null default 'event'   check (kind in ('semester','exam','break','holiday','event')),
  impact      text not null default 'neutral' check (impact in ('empties','fuller','neutral')),
  note        text,
  imported    boolean not null default false,
  created_at  timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists calendar_events_start on public.calendar_events (start_date);

-- Staff and signed-in users. id is text so admin invites ('u-...') and
-- auth-created rows (the auth uid) share one table.
create table if not exists public.accounts (
  id             text primary key,
  auth_uid       uuid unique references auth.users(id) on delete set null,
  name           text,
  email          text not null unique,
  role           text not null default 'visitor' check (role in ('visitor','student','officer','admin')),
  staff          boolean not null default false,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);

-- Page grants and grantable rights, edited on the Access control page.
create table if not exists public.role_grants (
  id              int primary key default 1 check (id = 1),
  grants_version  int not null default 2,
  grants          jsonb not null,
  action_grants   jsonb not null,
  updated_at      timestamptz not null default now()
);

create table if not exists public.notifications (
  id          text primary key,
  kind        text not null default 'info',
  title       text not null,
  body        text,
  data        jsonb,
  created_at  timestamptz not null default now(),
  read        boolean not null default false
);
create index if not exists notifications_created on public.notifications (created_at desc);

-- Next-hour headline forecast, one row per lot. Written by model-server.
create table if not exists public.ai_forecast (
  lot_id               text primary key references public.lot(id) on delete cascade,
  predicted_free_bays  int not null,
  predicted_occupied   int not null,
  horizon_minutes      int not null default 60,
  day_context          text,
  model_name           text,
  model_accuracy       numeric,   -- R² on the held-out test period
  mae                  numeric,   -- test MAE, scaled to this lot's capacity
  capacity             int not null,
  target_time          timestamptz not null,
  updated_at           timestamptz not null default now()
);

-- 24-hour forecast curve. Written by model-server.
create table if not exists public.forecast_hourly (
  lot_id              text not null references public.lot(id) on delete cascade,
  target_hour         timestamptz not null,
  predicted_occupied  int not null,
  predicted_free      int not null,
  occupancy_rate      numeric not null,
  model               text not null,
  generated_at        timestamptz not null default now(),
  primary key (lot_id, target_hour)
);

-- Actual hourly history the model server keeps for Model B's lag features
-- (occupancy 1, 2, 3, 24 and 168 hours ago). Written by model-server.
create table if not exists public.occupancy_hourly (
  lot_id     text not null references public.lot(id) on delete cascade,
  hour       timestamptz not null,   -- start of the hour
  cars_in    int not null default 0,
  cars_out   int not null default 0,
  occupancy  int not null,           -- cars parked at the end of the hour
  capacity   int not null,
  primary key (lot_id, hour)
);

-- ---------------------------------------------------------------------
-- 3. Role helpers (SECURITY DEFINER so policies can call them without
--    recursing into the accounts policies)
-- ---------------------------------------------------------------------
create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from public.accounts where auth_uid = auth.uid() limit 1),
    'visitor'
  );
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_app_role() = 'admin';
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_app_role() in ('officer', 'admin');
$$;

create or replace function public.can_edit_calendar()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_app_role() = 'admin'
      or coalesce(
           (select (action_grants -> 'calendar.edit') ? public.current_app_role()
              from public.role_grants where id = 1),
           false);
$$;

-- ---------------------------------------------------------------------
-- 4. Accounts: create or link on first sign-in, protect role changes
-- ---------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_email   text := lower(coalesce(new.email, ''));
  v_domain  text := split_part(v_email, '@', 2);
  v_name    text := coalesce(new.raw_user_meta_data ->> 'full_name',
                             new.raw_user_meta_data ->> 'name',
                             split_part(v_email, '@', 1));
  v_cfg     public.app_config;
  v_role    text := 'visitor';
begin
  if v_email = '' then
    return new;
  end if;

  -- An admin invited this email on the Users page: link it, keep that role.
  update public.accounts
     set auth_uid = new.id,
         name = coalesce(nullif(name, ''), v_name),
         last_login_at = now()
   where email = v_email and auth_uid is null;
  if found then
    return new;
  end if;

  select * into v_cfg from public.app_config where id = 1;
  if v_domain = any(coalesce(v_cfg.student_domains, '{}'))
     or v_domain like 'student.%' or v_domain like 'studentmail.%' or v_domain like 'siswa.%' then
    v_role := 'student';
  elsif v_domain = any(coalesce(v_cfg.staff_domains, '{}')) then
    v_role := 'officer';
  end if;

  insert into public.accounts (id, auth_uid, name, email, role, staff, last_login_at)
  values (new.id::text, new.id, v_name, v_email, v_role, v_role in ('officer','admin'), now())
  on conflict (email) do update set auth_uid = excluded.auth_uid, last_login_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Non-admins may rename themselves, nothing else. Runs from the SQL editor
-- and with the service-role key (auth.uid() is null there) without limits,
-- which is how you promote the first admin.
create or replace function public.protect_account_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.role     := old.role;
    new.staff    := old.staff;
    new.email    := old.email;
    new.auth_uid := old.auth_uid;
    new.id       := old.id;
  end if;
  new.email := lower(new.email);
  new.staff := new.role in ('officer', 'admin');
  return new;
end;
$$;

drop trigger if exists accounts_protect on public.accounts;
create trigger accounts_protect
  before update on public.accounts
  for each row execute function public.protect_account_fields();

create or replace function public.touch_last_login()
returns void language sql security definer set search_path = public as $$
  update public.accounts set last_login_at = now() where auth_uid = auth.uid();
$$;

-- ---------------------------------------------------------------------
-- 5. Occupancy is maintained in Postgres
-- ---------------------------------------------------------------------
create or replace function public.clamp_lot()
returns trigger language plpgsql as $$
begin
  new.occupied   := least(greatest(new.occupied, 0), new.capacity);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists lot_clamp on public.lot;
create trigger lot_clamp
  before insert or update on public.lot
  for each row execute function public.clamp_lot();

create or replace function public.apply_gate_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.lot
     set occupied = occupied + case when new.direction = 'in' then 1 else -1 end
   where id = new.lot_id;
  return new;
end;
$$;

drop trigger if exists gate_events_apply on public.gate_events;
create trigger gate_events_apply
  after insert on public.gate_events
  for each row execute function public.apply_gate_event();

create or replace function public.apply_correction()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.lot set occupied = new.next where id = new.lot_id;
  return new;
end;
$$;

drop trigger if exists corrections_apply on public.corrections;
create trigger corrections_apply
  after insert on public.corrections
  for each row execute function public.apply_correction();

-- Called by /api/ingest with the service-role key. One heartbeat from the ESP32:
-- insert its events, store zone counts, record last_seen. When the board sends
-- zones, their sum is the occupancy (the board is the counter), exactly like the
-- old server/bridge.mjs.
create or replace function public.ingest_board(
  p_lot_id    text,
  p_events    jsonb,
  p_zones     jsonb,
  p_uptime_ms bigint
) returns int language plpgsql security definer set search_path = public as $$
declare
  v_occupied int;
begin
  insert into public.lot (id) values (p_lot_id) on conflict (id) do nothing;

  insert into public.gate_events (lot_id, direction, gate, zone, source, ts)
  select p_lot_id, e.direction, e.gate, e.zone, 'sensor', coalesce(e.ts, now())
    from jsonb_to_recordset(coalesce(p_events, '[]'::jsonb))
         as e(direction text, gate text, zone text, ts timestamptz)
   where e.direction in ('in', 'out')
   order by e.ts;

  update public.lot
     set zones     = coalesce(p_zones, zones),
         occupied  = case
                       when p_zones is not null and jsonb_array_length(p_zones) > 0
                       then (select coalesce(sum((z ->> 'occupied')::int), 0)
                               from jsonb_array_elements(p_zones) z)
                       else occupied
                     end,
         last_seen = now(),
         uptime_ms = p_uptime_ms
   where id = p_lot_id
  returning occupied into v_occupied;

  return v_occupied;
end;
$$;

revoke all on function public.ingest_board(text, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.ingest_board(text, jsonb, jsonb, bigint) to service_role;

-- ---------------------------------------------------------------------
-- 6. Row Level Security
-- ---------------------------------------------------------------------
alter table public.app_config       enable row level security;
alter table public.lot              enable row level security;
alter table public.gate_events      enable row level security;
alter table public.corrections      enable row level security;
alter table public.calendar_events  enable row level security;
alter table public.accounts         enable row level security;
alter table public.role_grants      enable row level security;
alter table public.notifications    enable row level security;
alter table public.ai_forecast      enable row level security;
alter table public.forecast_hourly  enable row level security;
alter table public.occupancy_hourly enable row level security;

-- app_config: no policies, so only the SQL editor and the service role see it.

-- lot
drop policy if exists "lot read"         on public.lot;
drop policy if exists "lot admin update" on public.lot;
create policy "lot read"         on public.lot for select using (true);
create policy "lot admin update" on public.lot for update using (public.is_admin()) with check (public.is_admin());

-- gate_events: read by all; written only by ingest_board() (service role)
drop policy if exists "gate events read" on public.gate_events;
create policy "gate events read" on public.gate_events for select using (true);

-- corrections: officers and admins
drop policy if exists "corrections read"         on public.corrections;
drop policy if exists "corrections staff insert" on public.corrections;
create policy "corrections read"         on public.corrections for select using (true);
create policy "corrections staff insert" on public.corrections for insert with check (public.is_staff());

-- calendar: everyone reads, calendar.edit writes
drop policy if exists "calendar read"   on public.calendar_events;
drop policy if exists "calendar insert" on public.calendar_events;
drop policy if exists "calendar update" on public.calendar_events;
drop policy if exists "calendar delete" on public.calendar_events;
create policy "calendar read"   on public.calendar_events for select using (true);
create policy "calendar insert" on public.calendar_events for insert with check (public.can_edit_calendar());
create policy "calendar update" on public.calendar_events for update using (public.can_edit_calendar()) with check (public.can_edit_calendar());
create policy "calendar delete" on public.calendar_events for delete using (public.can_edit_calendar());

-- accounts: you see yourself; admins see and manage everyone
drop policy if exists "accounts read"   on public.accounts;
drop policy if exists "accounts insert" on public.accounts;
drop policy if exists "accounts update" on public.accounts;
drop policy if exists "accounts delete" on public.accounts;
create policy "accounts read"   on public.accounts for select using (auth_uid = auth.uid() or public.is_admin());
create policy "accounts insert" on public.accounts for insert with check (public.is_admin());
create policy "accounts update" on public.accounts for update using (auth_uid = auth.uid() or public.is_admin());
create policy "accounts delete" on public.accounts for delete using (public.is_admin());

-- role grants
drop policy if exists "grants read"         on public.role_grants;
drop policy if exists "grants admin insert" on public.role_grants;
drop policy if exists "grants admin update" on public.role_grants;
create policy "grants read"         on public.role_grants for select using (true);
create policy "grants admin insert" on public.role_grants for insert with check (public.is_admin());
create policy "grants admin update" on public.role_grants for update using (public.is_admin()) with check (public.is_admin());

-- notifications: everyone reads, signed-in users write
drop policy if exists "notifications read"   on public.notifications;
drop policy if exists "notifications insert" on public.notifications;
drop policy if exists "notifications update" on public.notifications;
create policy "notifications read"   on public.notifications for select using (true);
create policy "notifications insert" on public.notifications for insert to authenticated with check (true);
create policy "notifications update" on public.notifications for update to authenticated using (true) with check (true);

-- model output: read-only to the app, written with the service-role key
drop policy if exists "forecast read"         on public.ai_forecast;
drop policy if exists "forecast hourly read"  on public.forecast_hourly;
drop policy if exists "occupancy hourly read" on public.occupancy_hourly;
create policy "forecast read"         on public.ai_forecast      for select using (true);
create policy "forecast hourly read"  on public.forecast_hourly  for select using (true);
create policy "occupancy hourly read" on public.occupancy_hourly for select using (true);

-- ---------------------------------------------------------------------
-- 7. Realtime: the dashboard subscribes to these tables
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['lot','gate_events','corrections','calendar_events','accounts',
                           'role_grants','notifications','ai_forecast','forecast_hourly']
  loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 8. Seed data (only inserted when missing)
-- ---------------------------------------------------------------------
insert into public.lot (id, lot_name, capacity, occupied)
values ('main', 'Kolej Kediaman Tuanku Tengku Fauziah', 120, 0)
on conflict (id) do nothing;

insert into public.role_grants (id, grants_version, grants, action_grants)
values (
  1, 2,
  '{
    "visitor": ["gate", "profile"],
    "student": ["gate", "live", "peaks", "calendar", "profile"],
    "officer": ["gate", "live", "peaks", "calendar", "profile"],
    "admin":   ["gate", "live", "events", "peaks", "calendar", "users", "access", "settings", "profile"]
  }'::jsonb,
  '{"calendar.edit": ["admin"]}'::jsonb
)
on conflict (id) do nothing;

insert into public.calendar_events (id, title, start_date, end_date, kind, impact, note) values
  ('cal-christmas-' || extract(year from current_date)::int,
     'Christmas Day',
     make_date(extract(year from current_date)::int, 12, 25),
     make_date(extract(year from current_date)::int, 12, 25),
     'holiday', 'fuller', 'Public holiday. Matches the model''s "Christmas Day" feature.'),
  ('cal-newyear-' || (extract(year from current_date)::int + 1),
     'New Year''s Day',
     make_date(extract(year from current_date)::int + 1, 1, 1),
     make_date(extract(year from current_date)::int + 1, 1, 1),
     'holiday', 'fuller', 'Public holiday. Matches the model''s "New Year''s Day" feature.')
on conflict (id) do nothing;

insert into public.notifications (id, kind, title, body, data, read)
values ('notif-seed-1', 'info', 'Parking system initialised',
        'Connected to Supabase for live monitoring.',
        '{"event": "system_init"}'::jsonb, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 9. After your first Google sign-in, make yourself admin:
--
--   update public.accounts set role = 'admin' where email = 'you@example.com';
--
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 10. OPTIONAL: let Supabase wake the model server on a schedule.
--     Useful when the model server sleeps when idle (e.g. a free Render
--     instance). Enable the pg_cron and pg_net extensions first
--     (Database → Extensions), then replace the URL and key and run:
--
-- select cron.schedule(
--   'parking-forecast-every-10-min',
--   '*/10 * * * *',
--   $cron$
--     select net.http_post(
--       url     := 'https://YOUR-MODEL-SERVER/run',
--       headers := jsonb_build_object('Content-Type', 'application/json',
--                                     'X-Api-Key', 'YOUR_MODEL_API_KEY'),
--       body    := '{}'::jsonb,
--       timeout_milliseconds := 30000
--     );
--   $cron$
-- );
--
--   To stop it:  select cron.unschedule('parking-forecast-every-10-min');
-- ---------------------------------------------------------------------
