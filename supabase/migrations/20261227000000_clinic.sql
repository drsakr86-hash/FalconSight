-- Server side of FalconSight. Not deployed. Do not store real patients here before the
-- hosting location and the legal basis are settled (see docs/server.md).

create schema private;
revoke all on schema private from public;

create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  ai_monthly_limit int not null default 200 check (ai_monthly_limit >= 0)
);

-- One clinic per account keeps every rule below simple to check.
create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  clinic_id uuid not null references public.clinics (id),
  role text not null check (role in ('doctor', 'technician', 'admin')),
  full_name text not null
);
create index on public.members (clinic_id);

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id),
  name text not null check (length(trim(name)) > 0),
  mrn text,
  created_at timestamptz not null default now(),
  unique (clinic_id, mrn),
  unique (clinic_id, id)
);

create table public.reports (
  id text primary key,
  clinic_id uuid not null,
  patient_id uuid not null,
  number text not null,
  version int not null default 1 check (version > 0),
  amends text references public.reports (id),
  status text not null default 'draft' check (status in ('draft', 'reviewed', 'final')),
  exam_date date not null,
  body jsonb not null,
  created_by uuid not null default auth.uid(),
  approved_by uuid,
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  -- The patient must belong to the same clinic as the report.
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id),
  unique (clinic_id, number, version)
);
create index on public.reports (clinic_id, exam_date desc);
create index on public.reports (patient_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  clinic_id uuid not null,
  user_id uuid,
  action text not null,
  entity text not null,
  entity_id text not null
);
create index on public.audit_log (clinic_id, at desc);

create table private.ai_usage (
  clinic_id uuid not null references public.clinics (id),
  month date not null,
  uses int not null default 0,
  primary key (clinic_id, month)
);

-- security definer: the policies on "members" would otherwise call themselves.
create function private.my_clinic() returns uuid language sql stable security definer set search_path = '' as
  $$ select clinic_id from public.members where user_id = auth.uid() $$;
create function private.my_role() returns text language sql stable security definer set search_path = '' as
  $$ select role from public.members where user_id = auth.uid() $$;

-- ---------------------------------------------------------------- rules for reports
create function private.guard_report() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.status = 'final' then
    raise exception 'A final report cannot be changed or deleted' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;

  if tg_op = 'UPDATE' and (new.id, new.clinic_id, new.patient_id, new.created_by, new.number, new.version) is distinct from
                          (old.id, old.clinic_id, old.patient_id, old.created_by, old.number, old.version) then
    raise exception 'The identity of a report cannot be changed' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  if new.version > 1 and not exists (
    select 1 from public.reports r where r.id = new.amends and r.clinic_id = new.clinic_id
      and r.patient_id = new.patient_id and r.status = 'final' and r.version = new.version - 1) then
    raise exception 'A new version must correct the previous final version' using errcode = '23514';
  end if;

  -- Approval is stamped here, so a client cannot claim somebody else's approval.
  new.updated_at := now();
  new.approved_by := null;
  new.approved_at := null;
  if new.status <> 'draft' and private.my_role() is distinct from 'doctor' then
    raise exception 'Only a doctor can review or approve a report' using errcode = '42501';
  end if;
  if new.status = 'final' then
    new.approved_by := auth.uid();
    new.approved_at := now();
  end if;
  return new;
end $$;
create trigger guard_report before insert or update or delete on public.reports
  for each row execute function private.guard_report();

create function private.write_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
begin
  insert into public.audit_log (clinic_id, user_id, action, entity, entity_id)
  values ((r ->> 'clinic_id')::uuid, auth.uid(),
          lower(tg_op) || case when tg_table_name = 'reports' and tg_op <> 'DELETE' then ':' || (r ->> 'status') else '' end,
          tg_table_name, coalesce(r ->> 'id', r ->> 'user_id'));
  return null;
end $$;
create trigger audit after insert or update or delete on public.patients for each row execute function private.write_audit();
create trigger audit after insert or update or delete on public.reports for each row execute function private.write_audit();
create trigger audit after insert or update or delete on public.members for each row execute function private.write_audit();

-- ---------------------------------------------------------------- what the app may call
-- Reading a report's content goes through here so that every opening is logged.
create function public.open_report(report_id text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.reports;
begin
  select * into r from public.reports where id = report_id and clinic_id = private.my_clinic() and private.my_role() in ('doctor', 'technician');
  if not found then raise exception 'Report not found' using errcode = '42501'; end if;
  insert into public.audit_log (clinic_id, user_id, action, entity, entity_id) values (r.clinic_id, auth.uid(), 'open', 'reports', r.id);
  return to_jsonb(r);
end $$;

-- Counts one use of the AI feature. False means the monthly limit is reached.
create function public.use_ai() returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c uuid := private.my_clinic();
  allowed int;
  n int;
begin
  if c is null or private.my_role() not in ('doctor', 'technician') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select ai_monthly_limit into allowed from public.clinics where id = c;
  if allowed = 0 then return false; end if;
  insert into private.ai_usage as u (clinic_id, month, uses) values (c, date_trunc('month', now())::date, 1)
    on conflict (clinic_id, month) do update set uses = u.uses + 1 where u.uses < allowed
    returning uses into n;
  return n is not null;
end $$;

-- ---------------------------------------------------------------- access
alter table public.clinics enable row level security;
alter table public.members enable row level security;
alter table public.patients enable row level security;
alter table public.reports enable row level security;
alter table public.audit_log enable row level security;
alter table private.ai_usage enable row level security;

revoke all on public.clinics, public.members, public.patients, public.reports, public.audit_log from anon, authenticated;
revoke all on all functions in schema private from public;
revoke all on function public.open_report(text), public.use_ai() from public, anon;

grant usage on schema private to authenticated;
grant execute on function private.my_clinic(), private.my_role(), public.open_report(text), public.use_ai() to authenticated;
grant select on public.clinics, public.audit_log to authenticated;
grant select, insert, update, delete on public.members to authenticated;
grant select, insert on public.patients to authenticated;
grant update (name, mrn) on public.patients to authenticated;
grant insert, update, delete on public.reports to authenticated;
-- Every column except "body": see open_report().
grant select (id, clinic_id, patient_id, number, version, amends, status, exam_date, created_by, approved_by, approved_at, updated_at) on public.reports to authenticated;

create policy read on public.clinics for select to authenticated using (id = (select private.my_clinic()));

create policy read on public.members for select to authenticated using (clinic_id = (select private.my_clinic()));
-- Admins manage others but not themselves, so a clinic cannot lose its last admin by mistake.
create policy manage on public.members for all to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.my_role()) = 'admin' and user_id <> (select auth.uid()))
  with check (clinic_id = (select private.my_clinic()) and (select private.my_role()) = 'admin' and user_id <> (select auth.uid()));

create policy clinical on public.patients for all to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.my_role()) in ('doctor', 'technician'))
  with check (clinic_id = (select private.my_clinic()) and (select private.my_role()) in ('doctor', 'technician'));
create policy clinical on public.reports for all to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.my_role()) in ('doctor', 'technician'))
  with check (clinic_id = (select private.my_clinic()) and (select private.my_role()) in ('doctor', 'technician'));

create policy admin_read on public.audit_log for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.my_role()) = 'admin');
