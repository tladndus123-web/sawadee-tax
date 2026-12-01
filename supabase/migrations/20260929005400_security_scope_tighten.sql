-- Security scope tighten (2026-12-01):
-- 1. Enforce `members.admin_screens` in the database for sensitive admin tables (payroll, contracts, calendar events,
--    expense-claim decisions), not only in the UI (`ScreenGuard`).
-- 2. Scope `storage.objects` ("photos read", "photos remove", contract file policies) and `purge_document` by branch
--    and screen access so an admin kept out of a branch cannot read or remove that branch's photos or contracts.
-- 3. Automatically revoke `bot_keys` and disable `bot_webhooks` when an owner loses active owner status.

create or replace function public.can_open_screen(p_screen text) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members
    where user_id = auth.uid()
      and disabled_at is null
      and (role <> 'admin' or owner or admin_screens is null or p_screen = any (admin_screens))
  );
$$;
revoke all on function public.can_open_screen(text) from public, anon;
grant execute on function public.can_open_screen(text) to authenticated;

create or replace function public.is_full_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members m
    where m.user_id = auth.uid()
      and m.role = 'admin'
      and m.disabled_at is null
      and (m.owner or (m.admin_screens is null and not exists (select 1 from public.member_branch_blocks b where b.user_id = m.user_id)))
  );
$$;
revoke all on function public.is_full_admin() from public, anon;
grant execute on function public.is_full_admin() to authenticated;

-- Contract access matches ContractBox: company-wide contracts require a full admin; branch contracts require an
-- unrestricted-screen admin who is allowed into that branch.
create or replace function public.admin_can_contract(p_branch uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select case
    when p_branch is null then public.is_full_admin()
    else public.admin_for(p_branch)
      and exists (select 1 from public.members m where m.user_id = auth.uid() and m.role = 'admin' and m.disabled_at is null and (m.owner or m.admin_screens is null))
  end;
$$;
revoke all on function public.admin_can_contract(uuid) from public, anon;
grant execute on function public.admin_can_contract(uuid) to authenticated;

-- Payroll (salaries, 13-digit national IDs, attendance, checks, LINE link codes): requires the payroll screen
alter policy "employees admin" on public.employees
  using (public.admin_for(branch_id) and public.can_open_screen('payroll'))
  with check (public.admin_for(branch_id) and public.can_open_screen('payroll'));

alter policy "payroll admin" on public.payroll_lines
  using (public.admin_for(branch_id) and public.can_open_screen('payroll'))
  with check (public.admin_for(branch_id) and public.can_open_screen('payroll'));

alter policy "payroll checks admin" on public.payroll_checks
  using (public.admin_for_employee(employee_id) and public.can_open_screen('payroll'))
  with check (public.admin_for_employee(employee_id) and public.can_open_screen('payroll'));

alter policy "attendance admin" on public.attendance
  using (public.admin_for_employee(employee_id) and public.can_open_screen('payroll'))
  with check (public.admin_for_employee(employee_id) and public.can_open_screen('payroll'));

create or replace function public.employee_line_code(p_employee uuid) returns text
  language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not (public.admin_for_employee(p_employee) and public.can_open_screen('payroll')) then
    raise exception 'admin_only';
  end if;
  if not exists (select 1 from public.employees where id = p_employee) then
    raise exception 'no_employee';
  end if;
  delete from public.employee_link_codes where expires_at < now();
  loop
    v := lpad(floor(random() * 1000000)::int::text, 6, '0');
    if exists (select 1 from public.line_link_codes where code = v and expires_at > now()) then
      continue;
    end if;
    begin
      insert into public.employee_link_codes (code, employee_id, expires_at)
      values (v, p_employee, now() + interval '10 minutes')
      on conflict (employee_id) do update set code = excluded.code, expires_at = excluded.expires_at;
      return v;
    exception when unique_violation then
    end;
  end loop;
end $$;
revoke execute on function public.employee_line_code(uuid) from public, anon;
grant execute on function public.employee_line_code(uuid) to authenticated;

-- Contracts and deleted contracts in trash
alter policy "contracts admins" on public.contracts
  using (public.admin_can_contract(branch_id))
  with check (public.admin_can_contract(branch_id));

alter policy "admins read trash" on public.trash
  using (
    public.is_admin()
    and (branch_id is null or public.admin_for(branch_id))
    and (kind <> 'contracts' or public.admin_can_contract(branch_id))
  );

create or replace function public.restore_trash(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
declare
  t public.trash;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then
    raise exception 'trash % not found', p_id;
  end if;
  if not (
    public.is_admin()
    and (t.branch_id is null or public.admin_for(t.branch_id))
    and (t.kind <> 'contracts' or public.admin_can_contract(t.branch_id))
  ) then
    raise exception 'only admins restore deleted records' using errcode = '42501';
  end if;
  if t.kind = 'sales' then
    insert into public.sales select * from jsonb_populate_record(null::public.sales, t."row");
  elsif t.kind = 'cash_moves' then
    insert into public.cash_moves select * from jsonb_populate_record(null::public.cash_moves, t."row");
  else
    insert into public.contracts select * from jsonb_populate_record(null::public.contracts, t."row");
  end if;
  delete from public.trash where id = p_id;
end $$;
revoke all on function public.restore_trash(bigint) from public, anon;
grant execute on function public.restore_trash(bigint) to authenticated;

-- Expense claims (admin management requires the expenses screen; personal waiting claims still belong to the claimer)
alter policy "claims read" on public.expense_claims
  using ((public.admin_for(branch_id) and public.can_open_screen('expenses')) or (public.is_member() and user_id = auth.uid()));
alter policy "claims add" on public.expense_claims
  with check (public.is_member() and ((public.admin_for(branch_id) and public.can_open_screen('expenses')) or user_id = auth.uid()));
alter policy "claims change" on public.expense_claims
  using ((public.admin_for(branch_id) and public.can_open_screen('expenses')) or (public.is_member() and user_id = auth.uid() and status = 'pending'))
  with check ((public.admin_for(branch_id) and public.can_open_screen('expenses')) or user_id = auth.uid());
alter policy "claims remove" on public.expense_claims
  using ((public.admin_for(branch_id) and public.can_open_screen('expenses')) or (public.is_member() and user_id = auth.uid() and status = 'pending'));

-- Calendar company dates require the calendar screen
alter policy "calendar admin" on public.calendar_events
  using (public.is_admin() and public.can_open_screen('calendar'))
  with check (public.is_admin() and public.can_open_screen('calendar'));

-- Purging trashed documents: must be allowed on the document's branch and the ledger screen
create or replace function public.purge_document(p_id uuid) returns text
  language plpgsql security definer set search_path = public as $$
declare
  d public.documents;
begin
  if not public.is_admin() then
    raise exception 'only admins can delete documents for good' using errcode = '42501';
  end if;
  select * into d from public.documents where id = p_id for update;
  if not found then
    raise exception 'document % not found', p_id;
  end if;
  if not (public.admin_for(d.branch_id) and public.can_open_screen('ledger')) then
    raise exception 'only admins can delete documents for good' using errcode = '42501';
  end if;
  if d.deleted_at is null then
    raise exception 'move the document to the trash first';
  end if;
  if d.status = 'reviewed' and public.month_locked(public.claim_month(d.tax_month, d.doc_date)) then
    raise exception 'month_locked: % is closed', public.claim_month(d.tax_month, d.doc_date);
  end if;

  insert into public.document_purges (document_id, doc_no, seller, doc_date, net, vat, status, delete_reason, deleted_by, deleted_at, purged_by)
  values (d.id, d.doc_no, d.seller, d.doc_date, d.net, d.vat, d.status, d.delete_reason, d.deleted_by, d.deleted_at, auth.uid());
  update public.line_messages set document_id = null where document_id = p_id;
  delete from public.document_items where document_id = p_id;
  delete from public.documents where id = p_id;
  return d.photo_path;
end $$;
revoke execute on function public.purge_document(uuid) from public, anon;
grant execute on function public.purge_document(uuid) to authenticated;

-- Storage: drop unconditional `is_admin()` so branch blocks and contract rules hold on files too
drop policy "photos read" on storage.objects;
create policy "photos read" on storage.objects for select using (
  bucket_id = 'documents' and public.is_member() and (
    exists (select 1 from public.documents d where d.id::text = split_part(objects.name, '/', 1))
    or exists (select 1 from public.sales s where s.photo_path = objects.name)
    or exists (select 1 from public.expense_claims e where e.id::text = split_part(objects.name, '/', 1))
    or (objects.name like 'contracts/%' and (
      exists (select 1 from public.contracts c where c.id::text = split_part(objects.name, '/', 2))
      or (objects.owner = auth.uid() and public.admin_can_contract(null))
    ))
    or objects.name like 'sample/%'
  )
);

drop policy "photos remove" on storage.objects;
create policy "photos remove" on storage.objects for delete using (
  bucket_id = 'documents' and public.is_admin() and (
    exists (select 1 from public.document_purges p where p.document_id::text = split_part(objects.name, '/', 1) and p.purged_by = auth.uid())
    or (objects.name like 'contracts/%' and (
      exists (select 1 from public.contracts c where c.id::text = split_part(objects.name, '/', 2))
      or (objects.owner = auth.uid() and public.admin_can_contract(null))
    ))
  )
);

drop policy "contract files admins" on storage.objects;
create policy "contract files admins" on storage.objects as restrictive for insert
  with check (
    bucket_id <> 'documents'
    or objects.name not like 'contracts/%'
    or exists (select 1 from public.members m where m.user_id = auth.uid() and m.role = 'admin' and m.disabled_at is null and (m.owner or m.admin_screens is null))
  );

drop policy "contract files admins update" on storage.objects;
create policy "contract files admins update" on storage.objects as restrictive for update
  using (
    bucket_id <> 'documents'
    or objects.name not like 'contracts/%'
    or exists (select 1 from public.members m where m.user_id = auth.uid() and m.role = 'admin' and m.disabled_at is null and (m.owner or m.admin_screens is null))
  );

-- When an owner is demoted or disabled, revoke their Grok Bot keys and pause their webhooks immediately
create or replace function public.members_revoke_bot_on_owner_loss() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if old.owner and (not new.owner or new.role <> 'admin' or new.disabled_at is not null) then
    update public.bot_keys set revoked_at = coalesce(revoked_at, now()) where created_by = old.user_id and revoked_at is null;
    update public.bot_webhooks set enabled = false where created_by = old.user_id and enabled;
  end if;
  return new;
end $$;
drop trigger if exists members_revoke_bot_on_owner_loss on public.members;
create trigger members_revoke_bot_on_owner_loss after update on public.members
  for each row execute function public.members_revoke_bot_on_owner_loss();
revoke all on function public.members_revoke_bot_on_owner_loss() from public, anon, authenticated;
