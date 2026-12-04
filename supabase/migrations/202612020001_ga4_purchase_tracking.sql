begin;

alter table public.orders
  add column if not exists ga_client_id text,
  add column if not exists ga_session_id bigint;

alter table public.orders
  drop constraint if exists orders_ga_session_id_positive,
  add constraint orders_ga_session_id_positive check (ga_session_id is null or ga_session_id > 0);

create table if not exists public.ga4_checkout_contexts (
  checkout_token uuid primary key,
  client_id text not null check (client_id ~ '^[0-9]+\.[0-9]+$'),
  session_id bigint not null check (session_id > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ga4_purchase_outbox (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.ga4_checkout_contexts enable row level security;
alter table public.ga4_purchase_outbox enable row level security;
revoke all on public.ga4_checkout_contexts, public.ga4_purchase_outbox from public, anon, authenticated;
grant all on public.ga4_checkout_contexts, public.ga4_purchase_outbox to service_role;

create or replace function private.attach_ga4_checkout_context()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders as orders
     set ga_client_id = contexts.client_id,
         ga_session_id = contexts.session_id
    from public.ga4_checkout_contexts as contexts
   where orders.id = new.id
     and contexts.checkout_token = new.checkout_token
     and contexts.updated_at > now() - interval '30 days';
  return new;
end;
$$;

revoke all on function private.attach_ga4_checkout_context() from public, anon, authenticated;
drop trigger if exists orders_attach_ga4_checkout_context on public.orders;
create trigger orders_attach_ga4_checkout_context
after insert on public.orders
for each row execute function private.attach_ga4_checkout_context();

create or replace function private.enqueue_ga4_purchase_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.payment_status = 'paid'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'paid') then
    insert into public.ga4_purchase_outbox(order_id)
    values (new.id)
    on conflict (order_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.enqueue_ga4_purchase_event() from public, anon, authenticated;
drop trigger if exists orders_enqueue_ga4_purchase_event on public.orders;
create trigger orders_enqueue_ga4_purchase_event
after insert or update of payment_status on public.orders
for each row execute function private.enqueue_ga4_purchase_event();

create or replace function public.claim_ga4_purchase_event(p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_claimed uuid;
begin
  update public.ga4_purchase_outbox
     set status = 'processing', attempt_count = attempt_count + 1,
         last_error = null, updated_at = now()
   where id = p_event_id and status in ('pending', 'failed')
   returning id into v_claimed;
  return v_claimed is not null;
end;
$$;

create or replace function public.finish_ga4_purchase_event(p_event_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ga4_purchase_outbox
     set status = case when p_success then 'sent' else 'failed' end,
         sent_at = case when p_success then now() else sent_at end,
         last_error = case when p_success then null else left(coalesce(p_error, 'Pengiriman event gagal.'), 500) end,
         updated_at = now()
   where id = p_event_id and status = 'processing';
end;
$$;

revoke all on function public.claim_ga4_purchase_event(uuid) from public, anon, authenticated;
revoke all on function public.finish_ga4_purchase_event(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_ga4_purchase_event(uuid) to service_role;
grant execute on function public.finish_ga4_purchase_event(uuid, boolean, text) to service_role;

commit;
