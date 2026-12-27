\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = warning;
create schema t; grant usage on schema t to anon, authenticated;
create function t.id(n int) returns uuid language sql immutable as $$ select lpad(n::text, 32, '0')::uuid $$;
create function t.ok(b boolean, what text) returns void language plpgsql as
  $$ begin if b is not true then raise exception 'FAILED: %', what; end if; raise warning 'ok   %', what; end $$;
create function t.denied(q text, what text) returns void language plpgsql as $$
begin
  begin execute q; exception when insufficient_privilege or check_violation or foreign_key_violation then raise warning 'ok   %', what; return; end;
  raise exception 'FAILED (was allowed): %', what;
end $$;
create function t.rows(q text) returns bigint language plpgsql as $$ declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $$;

insert into auth.users select t.id(n) from generate_series(1, 6) n;
insert into clinics (id, name, ai_monthly_limit) values (t.id(100), 'A', 2), (t.id(200), 'B', 2);
insert into members (user_id, clinic_id, role, full_name) values
  (t.id(1), t.id(100), 'doctor', 'Doc A'), (t.id(2), t.id(100), 'technician', 'Tech A'), (t.id(3), t.id(100), 'admin', 'Admin A'), (t.id(4), t.id(200), 'doctor', 'Doc B');

set role authenticated;
\o /dev/null
-- technician of clinic A
select set_config('request.jwt.claims', json_build_object('sub', t.id(2))::text, false);
insert into patients (id, clinic_id, name, mrn) values (t.id(10), t.id(100), 'Patient A', '1');
insert into reports (id, clinic_id, patient_id, number, exam_date, body, approved_by) values ('r1', t.id(100), t.id(10), 'N1', '2026-01-01', '{"x":1}', t.id(1));
select t.ok((select approved_by is null and created_by = t.id(2) from reports where id = 'r1'), 'approval and author cannot be claimed');
select t.denied($$update reports set status = 'final' where id = 'r1'$$, 'a technician cannot approve');
select t.denied($$insert into reports (id, clinic_id, patient_id, number, exam_date, body, status) values ('r9', t.id(100), t.id(10), 'N9', '2026-01-01', '{}', 'final')$$, 'a technician cannot insert a final report');
select t.denied($$select body from reports$$, 'report content cannot be read without the log');
select t.denied($$insert into patients (clinic_id, name) values (t.id(200), 'x')$$, 'no patient in another clinic');
select t.denied($$insert into members values (t.id(5), t.id(100), 'doctor', 'x')$$, 'a technician cannot add members');
select t.ok(t.rows($$update members set role = 'admin'$$) = 0, 'a technician cannot change roles');
select t.ok((select count(*) from audit_log) = 0, 'a technician cannot read the log');
select t.denied($$insert into audit_log (clinic_id, action, entity, entity_id) values (t.id(100), 'x', 'x', 'x')$$, 'nobody can write to the log');
-- doctor of clinic A
select set_config('request.jwt.claims', json_build_object('sub', t.id(1))::text, false);
select t.denied($$update reports set patient_id = t.id(11) where id = 'r1'$$, 'a report cannot move to another patient');
update reports set status = 'final' where id = 'r1';
select t.ok((select approved_by = t.id(1) and approved_at is not null from reports where id = 'r1'), 'approval is stamped with the doctor');
select t.denied($$update reports set body = '{}' where id = 'r1'$$, 'a final report cannot be edited');
select t.denied($$update reports set status = 'draft' where id = 'r1'$$, 'a final report cannot be reopened');
select t.denied($$delete from reports where id = 'r1'$$, 'a final report cannot be deleted');
insert into reports (id, clinic_id, patient_id, number, version, amends, exam_date, body) values ('r2', t.id(100), t.id(10), 'N1', 2, 'r1', '2026-01-01', '{}');
select t.denied($$insert into reports (id, clinic_id, patient_id, number, version, amends, exam_date, body) values ('r3', t.id(100), t.id(10), 'N1', 3, 'r2', '2026-01-01', '{}')$$, 'only a final version can be corrected');
select t.ok(open_report('r1') -> 'body' = '{"x":1}', 'a doctor opens a report');
select t.ok(use_ai() and use_ai() and not use_ai(), 'the AI limit holds');
select t.denied($$select * from private.ai_usage$$, 'the usage counter is private');
select t.denied($$update clinics set ai_monthly_limit = 999$$, 'the limit cannot be raised from the app');
-- doctor of clinic B
select set_config('request.jwt.claims', json_build_object('sub', t.id(4))::text, false);
select t.ok((select count(*) from patients) + (select count(id) from reports) = 0, 'clinic B sees nothing of clinic A');
select t.ok((select count(*) from members) = 1 and (select count(*) from clinics) = 1, 'clinic B sees only itself');
select t.denied($$select open_report('r1')$$, 'clinic B cannot open a report of clinic A');
select t.denied($$insert into reports (id, clinic_id, patient_id, number, exam_date, body) values ('rb', t.id(200), t.id(10), 'N', '2026-01-01', '{}')$$, 'clinic B cannot attach a report to a patient of clinic A');
select t.ok(t.rows($$update patients set name = 'x'$$) = 0, 'clinic B cannot rename a patient of clinic A');
select t.ok(use_ai(), 'limits are separate for each clinic');
-- admin of clinic A
select set_config('request.jwt.claims', json_build_object('sub', t.id(3))::text, false);
select t.ok((select count(*) from patients) + (select count(id) from reports) = 0, 'an admin does not see patients');
select t.denied($$select open_report('r1')$$, 'an admin cannot open reports');
select t.denied($$select use_ai()$$, 'an admin cannot use the AI');
insert into members values (t.id(5), t.id(100), 'technician', 'New');
select t.denied($$insert into members values (t.id(6), t.id(200), 'doctor', 'x')$$, 'an admin cannot add members to another clinic');
select t.ok(t.rows($$update members set role = 'doctor' where user_id = t.id(3)$$) = 0, 'an admin cannot make themselves a doctor');
select t.ok((select count(*) from audit_log where action = 'open' and entity_id = 'r1' and user_id = t.id(1)) = 1, 'opening a report is logged');
select t.ok((select count(*) from audit_log where action = 'update:final') = 1, 'approval is logged');
select t.denied($$delete from audit_log$$, 'the log cannot be deleted');
-- signed in without a clinic
select set_config('request.jwt.claims', json_build_object('sub', t.id(6))::text, false);
select t.ok((select count(*) from patients) + (select count(*) from members) + (select count(*) from clinics) = 0, 'an account without a clinic sees nothing');
select t.denied($$insert into members values (t.id(6), t.id(100), 'admin', 'x')$$, 'an account cannot join a clinic by itself');
select t.denied($$select use_ai()$$, 'an account without a clinic cannot use the AI');
-- not signed in
reset role; set role anon;
select set_config('request.jwt.claims', '', false);
select t.denied($$select * from patients$$, 'visitors cannot read patients');
select t.denied($$select use_ai()$$, 'visitors cannot use the AI');
select t.denied($$select open_report('r1')$$, 'visitors cannot open reports');
