
-- ============ ENUM ============
create type public.app_role as enum ('admin', 'employee');

-- ============ helper: set_updated_at ============
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ============ PROFILES ============
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role public.app_role not null default 'employee',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;

create trigger t_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- ============ has_role / is_admin / is_active_user (security definer) ============
create or replace function public.is_admin(_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = _uid and role = 'admin' and is_active
  );
$$;

create or replace function public.is_active_user(_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = _uid and is_active
  );
$$;

-- profiles policies (após criar as funções para evitar recursão)
create policy "Users can view their own profile"
on public.profiles for select to authenticated
using (id = auth.uid());

create policy "Admins can view all profiles"
on public.profiles for select to authenticated
using (public.is_admin());

create policy "Users can update their own basic profile"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid() and role = (select role from public.profiles where id = auth.uid()));

create policy "Admins can insert profiles"
on public.profiles for insert to authenticated
with check (public.is_admin());

create policy "Admins can update any profile"
on public.profiles for update to authenticated
using (public.is_admin())
with check (public.is_admin());

-- ============ handle_new_user trigger ============
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ============ CLIENTS ============
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  cnpj text not null unique,
  razao_social text not null,
  nome_fantasia text,
  email text,
  logradouro text,
  numero text,
  complemento text,
  bairro text,
  municipio text,
  uf text,
  cep text,
  ploomes_contact_id bigint,
  raw_receita jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.clients to authenticated;
grant all on public.clients to service_role;
alter table public.clients enable row level security;
create trigger t_clients_updated_at before update on public.clients for each row execute function public.set_updated_at();

create policy "Active users can read clients"
on public.clients for select to authenticated
using (public.is_active_user());
create policy "Active users can insert clients"
on public.clients for insert to authenticated
with check (public.is_active_user());
create policy "Active users can update clients"
on public.clients for update to authenticated
using (public.is_active_user()) with check (public.is_active_user());
create policy "Admins can delete clients"
on public.clients for delete to authenticated
using (public.is_admin());

-- ============ DEALS ============
create table public.deals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  ploomes_deal_id bigint,
  pipeline text not null default 'Contratos',
  status text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.deals to authenticated;
grant all on public.deals to service_role;
alter table public.deals enable row level security;
create trigger t_deals_updated_at before update on public.deals for each row execute function public.set_updated_at();

create policy "Active users read deals" on public.deals for select to authenticated using (public.is_active_user());
create policy "Active users insert deals" on public.deals for insert to authenticated with check (public.is_active_user());
create policy "Active users update deals" on public.deals for update to authenticated using (public.is_active_user()) with check (public.is_active_user());

-- ============ CONTRACTS ============
create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  deal_id uuid references public.deals(id) on delete set null,
  created_by uuid not null references auth.users(id),
  template_name text not null default 'template_locacao_padrao',
  ploomes_document_id bigint,
  status text not null default 'draft',
  failed_step text,
  error_message text,
  recipient_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.contracts to authenticated;
grant all on public.contracts to service_role;
alter table public.contracts enable row level security;
create trigger t_contracts_updated_at before update on public.contracts for each row execute function public.set_updated_at();

create policy "Users see own contracts" on public.contracts for select to authenticated
using (created_by = auth.uid() and public.is_active_user());
create policy "Admins see all contracts" on public.contracts for select to authenticated
using (public.is_admin());
create policy "Active users create contracts" on public.contracts for insert to authenticated
with check (created_by = auth.uid() and public.is_active_user());
create policy "Users update own contracts" on public.contracts for update to authenticated
using (created_by = auth.uid() and public.is_active_user())
with check (created_by = auth.uid());
create policy "Admins update any contract" on public.contracts for update to authenticated
using (public.is_admin()) with check (public.is_admin());

-- ============ EQUIPMENT ============
create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  name text not null,
  serial_number text not null,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on public.equipment to authenticated;
grant all on public.equipment to service_role;
alter table public.equipment enable row level security;

create policy "Equipment visible with parent contract"
on public.equipment for select to authenticated
using (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and (c.created_by = auth.uid() or public.is_admin()) and public.is_active_user()));
create policy "Equipment insert with parent contract"
on public.equipment for insert to authenticated
with check (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and c.created_by = auth.uid() and public.is_active_user()));
create policy "Equipment update with parent contract"
on public.equipment for update to authenticated
using (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and (c.created_by = auth.uid() or public.is_admin())))
with check (true);
create policy "Equipment delete with parent contract"
on public.equipment for delete to authenticated
using (exists (select 1 from public.contracts c where c.id = equipment.contract_id
              and (c.created_by = auth.uid() or public.is_admin())));

-- ============ CONTRACT_EMAILS ============
create table public.contract_emails (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  provider text not null default 'office365',
  recipient text not null,
  subject text,
  status text not null default 'sent',
  error_message text,
  sent_at timestamptz not null default now()
);
grant select, insert, update, delete on public.contract_emails to authenticated;
grant all on public.contract_emails to service_role;
alter table public.contract_emails enable row level security;

create policy "Emails visible with contract"
on public.contract_emails for select to authenticated
using (exists (select 1 from public.contracts c where c.id = contract_emails.contract_id
              and (c.created_by = auth.uid() or public.is_admin())));
create policy "Emails insert by owner"
on public.contract_emails for insert to authenticated
with check (exists (select 1 from public.contracts c where c.id = contract_emails.contract_id
              and c.created_by = auth.uid()));

-- ============ INTEGRATION_CREDENTIALS ============
create table public.integration_credentials (
  id uuid primary key default gen_random_uuid(),
  service text not null unique,
  status text not null default 'unknown',
  last_tested_at timestamptz,
  last_error text,
  metadata jsonb,
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.integration_credentials to authenticated;
grant all on public.integration_credentials to service_role;
alter table public.integration_credentials enable row level security;
create trigger t_int_creds_updated_at before update on public.integration_credentials for each row execute function public.set_updated_at();

create policy "Admins manage integrations"
on public.integration_credentials for all to authenticated
using (public.is_admin()) with check (public.is_admin());

insert into public.integration_credentials (service, status) values
  ('ploomes','unknown'), ('smtp','unknown'), ('brasilapi','unknown')
on conflict (service) do nothing;

-- ============ GENERATION_LOGS ============
create table public.generation_logs (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  step text not null,
  status text not null,
  message text,
  payload jsonb,
  created_at timestamptz not null default now()
);
grant select, insert on public.generation_logs to authenticated;
grant all on public.generation_logs to service_role;
alter table public.generation_logs enable row level security;

create policy "Logs visible with contract"
on public.generation_logs for select to authenticated
using (exists (select 1 from public.contracts c where c.id = generation_logs.contract_id
              and (c.created_by = auth.uid() or public.is_admin())));
create policy "Logs insert by owner"
on public.generation_logs for insert to authenticated
with check (exists (select 1 from public.contracts c where c.id = generation_logs.contract_id
              and c.created_by = auth.uid()));

-- indexes
create index idx_contracts_created_by on public.contracts(created_by);
create index idx_contracts_status on public.contracts(status);
create index idx_equipment_contract on public.equipment(contract_id);
create index idx_gen_logs_contract on public.generation_logs(contract_id);
create index idx_clients_cnpj on public.clients(cnpj);
