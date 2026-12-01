-- Security scope tighten (…005400_security_scope_tighten.sql):
-- 1. Kept-out admins cannot read or purge photos/contracts of a blocked branch.
-- 2. Screen-limited admins cannot read payroll (salaries, national IDs) or contracts.
-- 3. Demoting or disabling an owner revokes their bot_keys and pauses their webhooks.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000ec001', 'owner1@test.local'),
  ('00000000-0000-0000-0000-0000000ec002', 'owner2@test.local'),
  ('00000000-0000-0000-0000-0000000ec003', 'kept-admin@test.local'),
  ('00000000-0000-0000-0000-0000000ec004', 'screen-admin@test.local');

insert into public.members (user_id, email, name, role, owner, admin_screens) values
  ('00000000-0000-0000-0000-0000000ec001', 'owner1@test.local', 'Owner 1', 'admin', true, null),
  ('00000000-0000-0000-0000-0000000ec002', 'owner2@test.local', 'Owner 2', 'admin', true, null),
  ('00000000-0000-0000-0000-0000000ec003', 'kept-admin@test.local', 'Kept Admin', 'admin', false, null),
  ('00000000-0000-0000-0000-0000000ec004', 'screen-admin@test.local', 'Screen Admin', 'admin', false, array['upload', 'ledger']);

insert into public.branches (id, no, name, sort) values ('00000000-0000-0000-0000-0000000ecb02', '00092', 'Branch Two', 92);
insert into public.member_branch_blocks (user_id, branch_id) values ('00000000-0000-0000-0000-0000000ec003', '00000000-0000-0000-0000-0000000ecb02');

-- Branch Two document (trashed) + photo, employee, and contract
insert into public.documents (id, branch_id, status, doc_no, deleted_at, deleted_by, delete_reason, photo_path)
values ('00000000-0000-0000-0000-0000000ecd02', '00000000-0000-0000-0000-0000000ecb02', 'draft', 'B2-1', now(), '00000000-0000-0000-0000-0000000ec001', 'dup', '00000000-0000-0000-0000-0000000ecd02/r.jpg');
insert into storage.objects (bucket_id, name, owner)
values ('documents', '00000000-0000-0000-0000-0000000ecd02/r.jpg', '00000000-0000-0000-0000-0000000ec001');

insert into public.employees (id, branch_id, name, rate, national_id)
values ('00000000-0000-0000-0000-0000000ece01', public.head_branch(), 'Nok', 25000, '1101700230705');

insert into public.contracts (id, title, branch_id)
values ('00000000-0000-0000-0000-0000000ecc01', 'Company Loan', null);
insert into storage.objects (bucket_id, name, owner)
values ('documents', 'contracts/00000000-0000-0000-0000-0000000ecc01/loan.pdf', '00000000-0000-0000-0000-0000000ec001');

-- Owner 2 has a live bot key and webhook
insert into public.bot_keys (id, name, key_hash, hint, created_by)
values ('00000000-0000-0000-0000-0000000ecb99', 'Owner2 Bot', repeat('e', 64), 'sk_sawa_o2', '00000000-0000-0000-0000-0000000ec002');
insert into public.bot_webhooks (id, name, url, key, created_by, enabled)
values ('00000000-0000-0000-0000-0000000eceb9', 'Owner2 Hook', 'https://example.test/o2', 'secretkey123', '00000000-0000-0000-0000-0000000ec002', true);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
set local role authenticated;

-- 1. Kept-out admin: cannot read or purge Branch Two's photo or company-wide contracts
select pg_temp.act_as('00000000-0000-0000-0000-0000000ec003');
select is((select count(*)::int from storage.objects where name = '00000000-0000-0000-0000-0000000ecd02/r.jpg'), 0, 'kept-out admin cannot read blocked branch photo');
select throws_ok($$ select public.purge_document('00000000-0000-0000-0000-0000000ecd02') $$, '42501', null, 'kept-out admin cannot purge blocked branch document');
select is((select count(*)::int from public.contracts where id = '00000000-0000-0000-0000-0000000ecc01'), 0, 'branch-limited admin cannot read company-wide contracts');
select is((select count(*)::int from storage.objects where name = 'contracts/00000000-0000-0000-0000-0000000ecc01/loan.pdf'), 0, 'nor read company-wide contract files');

-- 2. Screen-limited admin (no payroll, no contracts): cannot read employees, generate employee LINE code, or read contracts
select pg_temp.act_as('00000000-0000-0000-0000-0000000ec004');
select is((select count(*)::int from public.employees where id = '00000000-0000-0000-0000-0000000ece01'), 0, 'admin without payroll screen reads no employees');
select throws_ok($$ select public.employee_line_code('00000000-0000-0000-0000-0000000ece01') $$, 'P0001', 'admin_only', 'admin without payroll screen cannot create employee link code');
select is((select count(*)::int from public.contracts), 0, 'admin with limited screens reads no contracts');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner) values ('documents', 'contracts/00000000-0000-0000-0000-0000000ecc01/x.pdf', auth.uid()) $$,
  '42501', null, 'admin with limited screens cannot upload contract files');

-- 3. Owner sees everything and demoting Owner 2 revokes Owner 2's bot key and pauses their webhook
select pg_temp.act_as('00000000-0000-0000-0000-0000000ec001');
select is((select count(*)::int from storage.objects where name = '00000000-0000-0000-0000-0000000ecd02/r.jpg'), 1, 'owner still reads Branch Two photo');
select is((select count(*)::int from public.employees where id = '00000000-0000-0000-0000-0000000ece01'), 1, 'owner reads employees');
update public.members set owner = false where user_id = '00000000-0000-0000-0000-0000000ec002';

reset role;
select isnt((select revoked_at from public.bot_keys where id = '00000000-0000-0000-0000-0000000ecb99'), null, 'demoted owner bot key is automatically revoked');
select is((select enabled from public.bot_webhooks where id = '00000000-0000-0000-0000-0000000eceb9'), false, 'demoted owner webhook is automatically disabled');

select * from finish();
rollback;
