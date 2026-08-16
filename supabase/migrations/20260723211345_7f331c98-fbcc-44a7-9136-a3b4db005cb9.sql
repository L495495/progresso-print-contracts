
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end;
$$;

drop policy if exists "Equipment update with parent contract" on public.equipment;
create policy "Equipment update with parent contract"
on public.equipment for update to authenticated
using (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and (c.created_by = auth.uid() or public.is_admin())))
with check (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and (c.created_by = auth.uid() or public.is_admin())));

revoke execute on function public.is_admin(uuid) from public, anon;
revoke execute on function public.is_active_user(uuid) from public, anon;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
