-- Deleted sales, cash-box lines and contracts are kept (owner 2026-11-22, after the three-view check: a ledger document
-- goes through the trash and leaves a record, but these three were gone for good, a contract with its file).
-- Every delete — from the app, LINE or anywhere else — leaves the whole row here with who and when, and an admin puts
-- it back from 설정 → 삭제한 기록 (restore_trash). Nothing reads this table for figures: a deleted line stays out of
-- every total exactly as before. A contract's file stays in storage so that a restored contract still opens it.

create table if not exists public.trash (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('sales', 'cash_moves', 'contracts')),
  row_id     uuid not null,
  branch_id  uuid,                       -- for the read rule; no reference: the record outlives a branch
  "row"      jsonb not null,             -- the row as it was
  deleted_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz not null default now()
);
create index if not exists trash_deleted_at on public.trash (deleted_at desc);

alter table public.trash enable row level security;
drop policy if exists "admins read trash" on public.trash;
create policy "admins read trash" on public.trash for select to authenticated
  using (public.is_admin() and (branch_id is null or public.admin_for(branch_id)));
revoke all on public.trash from anon, authenticated;
grant select on public.trash to authenticated;
-- Rows come only from keep_deleted and leave only through restore_trash (both security definer)

create or replace function public.keep_deleted() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  insert into public.trash (kind, row_id, branch_id, "row", deleted_by)
  values (tg_table_name, old.id, old.branch_id, to_jsonb(old), auth.uid());
  return old;
end $$;

drop trigger if exists sales_keep_deleted on public.sales;
create trigger sales_keep_deleted after delete on public.sales for each row execute function public.keep_deleted();
drop trigger if exists cash_moves_keep_deleted on public.cash_moves;
create trigger cash_moves_keep_deleted after delete on public.cash_moves for each row execute function public.keep_deleted();
drop trigger if exists contracts_keep_deleted on public.contracts;
create trigger contracts_keep_deleted after delete on public.contracts for each row execute function public.keep_deleted();

-- Puts a deleted row back as it was. The tables' own rules still apply: a closed month refuses (month_locked), and a
-- sales line whose day / channel is in again meanwhile refuses (23505) — the app says which.
create or replace function public.restore_trash(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
declare
  t public.trash;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then
    raise exception 'trash % not found', p_id;
  end if;
  if not (public.is_admin() and (t.branch_id is null or public.admin_for(t.branch_id))) then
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
