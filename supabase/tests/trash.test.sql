-- Deleted sales / cash lines / contracts are kept and can be put back (…005200_trash.sql). Run: npm run db:test.
-- Everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000db001', 'boss-t@test.local'),
  ('00000000-0000-0000-0000-0000000db002', 'staff-t@test.local');
insert into public.members (user_id, email, name, role, owner) values
  ('00000000-0000-0000-0000-0000000db001', 'boss-t@test.local', 'Boss', 'admin', true),
  ('00000000-0000-0000-0000-0000000db002', 'staff-t@test.local', 'Staff', 'staff', false);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000db001');

insert into public.sales (id, sale_date, channel, gross, vat, bills) values ('00000000-0000-0000-0000-00000000f001', '2031-03-05', 'store', 10700, 700, 12);
insert into public.cash_moves (id, day, kind, amount, memo) values ('00000000-0000-0000-0000-00000000f002', '2031-03-05', 'in', 5200, 'float');
insert into public.contracts (id, title, party, amount, file_path) values ('00000000-0000-0000-0000-00000000f003', 'Shop lease', 'Landlord', 4500000, 'contracts/00000000-0000-0000-0000-00000000f003/lease.pdf');

delete from public.sales where id = '00000000-0000-0000-0000-00000000f001';
delete from public.cash_moves where id = '00000000-0000-0000-0000-00000000f002';
delete from public.contracts where id = '00000000-0000-0000-0000-00000000f003';

select is((select count(*)::int from public.trash where row_id in ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f003')), 3, 'each delete leaves a record');
select is((select deleted_by from public.trash where row_id = '00000000-0000-0000-0000-00000000f001'), '00000000-0000-0000-0000-0000000db001'::uuid, 'with who deleted it');
select is((select ("row"->>'gross')::numeric from public.trash where row_id = '00000000-0000-0000-0000-00000000f001'), 10700::numeric, 'and the row as it was');
select throws_ok($$ insert into public.trash (kind, row_id, "row") values ('sales', gen_random_uuid(), '{}') $$, '42501', null, 'nobody writes a record by hand');
select throws_ok($$ delete from public.trash $$, '42501', null, 'nobody removes a record by hand');

select pg_temp.act_as('00000000-0000-0000-0000-0000000db002');
select is((select count(*)::int from public.trash), 0, 'staff read no deleted records');
select throws_ok($$ select public.restore_trash((select max(id) from public.trash)) $$, null, null, 'staff cannot restore');

select pg_temp.act_as('00000000-0000-0000-0000-0000000db001');
select lives_ok($$ select public.restore_trash((select id from public.trash where row_id = '00000000-0000-0000-0000-00000000f001')) $$, 'an admin puts a sales line back');
select is((select gross from public.sales where id = '00000000-0000-0000-0000-00000000f001'), 10700::numeric, 'as it was');
select lives_ok($$ select public.restore_trash((select id from public.trash where row_id = '00000000-0000-0000-0000-00000000f003')) $$, 'and a contract');
select is((select file_path from public.contracts where id = '00000000-0000-0000-0000-00000000f003'), 'contracts/00000000-0000-0000-0000-00000000f003/lease.pdf', 'still pointing at its file');

select * from finish();
rollback;
