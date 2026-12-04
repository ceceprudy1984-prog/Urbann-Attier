-- DOKU Checkout: retain the current order validation, stock reservation,
-- member discount, affiliate attribution, and payment-confirmation workflow.
begin;

create unique index if not exists payments_doku_order_uidx
  on public.payments (order_id)
  where provider = 'doku';

-- Both hosted gateways reserve inventory before payment. When an order expires,
-- release the reservation without adding the reserved units to stock twice.
create or replace function private.restore_stock_when_order_cancelled()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_item record;
  v_product_id bigint;
begin
  if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
    for v_item in
      select oi.variant_id, oi.size_id, sum(oi.quantity)::integer as quantity
      from public.order_items oi
      where oi.order_id = new.id
      group by oi.variant_id, oi.size_id
      order by oi.variant_id, oi.size_id
    loop
      if v_item.variant_id is null or v_item.size_id is null then
        raise exception 'Stok tidak dapat dipulihkan karena varian atau ukuran pada rincian pesanan sudah tidak tersedia.';
      end if;
      select product_id into v_product_id from public.product_variants where id = v_item.variant_id;
      if v_product_id is null then
        raise exception 'Stok tidak dapat dipulihkan karena varian produk sudah dihapus.';
      end if;

      if new.payment_method in ('midtrans_snap', 'doku_checkout')
         and old.stock_reserved_at is not null and old.stock_deducted_at is null then
        update public.inventory
        set reserved_quantity = reserved_quantity - v_item.quantity, updated_at = now()
        where variant_id = v_item.variant_id and size_id = v_item.size_id
          and reserved_quantity >= v_item.quantity;
        if not found then raise exception 'Reservasi stok tidak dapat dilepas dengan aman.'; end if;
      elsif new.payment_method not in ('midtrans_snap', 'doku_checkout') or old.stock_deducted_at is not null then
        insert into public.inventory as existing_inventory (product_id, variant_id, size_id, stock_quantity)
        values (v_product_id, v_item.variant_id, v_item.size_id, v_item.quantity)
        on conflict (variant_id, size_id) do update
          set stock_quantity = coalesce(existing_inventory.stock_quantity, 0) + excluded.stock_quantity,
              updated_at = now();
      end if;
    end loop;
    if new.payment_method in ('midtrans_snap', 'doku_checkout')
       and old.stock_reserved_at is not null and old.stock_deducted_at is null then
      update public.orders set stock_reserved_at = null where id = new.id;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.prepare_doku_order(
  p_checkout_token uuid,
  p_customer jsonb,
  p_items jsonb,
  p_shipping jsonb,
  p_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, pg_temp
as $$
declare
  v_result jsonb;
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
  v_stock_item record;
begin
  perform set_config('app.affiliate_attribution_token', coalesce(p_customer->>'affiliate_attribution_token', ''), true);
  v_result := public.create_whatsapp_order_with_shipping(p_checkout_token, p_customer, p_items, p_shipping, p_customer_id);

  select * into v_order from public.orders where checkout_token = p_checkout_token for update;
  if not found or v_order.status = 'cancelled' then
    raise exception 'Pesanan ini sudah dibatalkan. Muat ulang checkout untuk membuat pesanan baru.';
  end if;
  if v_order.shipping_fee is null or v_order.total_amount is null then
    raise exception 'Tarif pengiriman atau total pesanan belum tersedia.';
  end if;

  if v_order.stock_reserved_at is null and v_order.stock_deducted_at is null and v_order.payment_status <> 'paid' then
    for v_stock_item in
      select variant_id, size_id, sum(quantity)::integer as quantity
      from public.order_items where order_id = v_order.id
      group by variant_id, size_id order by variant_id, size_id
    loop
      update public.inventory
      set stock_quantity = stock_quantity + v_stock_item.quantity,
          reserved_quantity = reserved_quantity + v_stock_item.quantity,
          updated_at = now()
      where variant_id = v_stock_item.variant_id and size_id = v_stock_item.size_id;
      if not found then raise exception 'Stok pesanan tidak dapat dicadangkan. Muat ulang checkout.'; end if;
    end loop;
    update public.orders set stock_reserved_at = now() where id = v_order.id;
  end if;

  update public.orders
  set payment_method = 'doku_checkout',
      status = case when status in ('needs_confirmation', 'awaiting_payment') then 'awaiting_payment' else status end,
      payment_status = case when payment_status in ('unpaid', 'waiting_confirmation') then 'waiting_confirmation' else payment_status end,
      shipping_status = 'ready_to_ship',
      updated_at = now()
  where id = v_order.id;
  select * into v_order from public.orders where id = v_order.id;

  select * into v_payment from public.payments where order_id = v_order.id and provider = 'doku' for update;
  if not found then
    insert into public.payments (order_id, provider, status, amount)
    values (v_order.id, 'doku', 'pending', v_order.total_amount)
    returning * into v_payment;
  elsif v_payment.amount <> v_order.total_amount then
    raise exception 'Nilai pembayaran pesanan berubah. Buat checkout baru.';
  end if;

  return v_result || jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'amount', v_order.total_amount,
    'payment_id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'payment_status', v_payment.status,
    'customer_id', v_order.customer_id,
    'discount_base_amount', v_order.discount_base_amount,
    'discount_amount', v_order.discount_amount,
    'discount_percent', v_order.discount_percent,
    'discount_order_number', v_order.discount_order_number,
    'discount_tokens_remaining', v_order.discount_tokens_remaining
  );
end;
$$;

create or replace function public.save_doku_checkout_url(
  p_payment_id uuid,
  p_checkout_url text,
  p_request_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(p_checkout_url, '') = '' or coalesce(p_request_id, '') = '' then
    raise exception 'Data checkout DOKU tidak lengkap.';
  end if;
  update public.payments
  set payment_reference = p_checkout_url,
      provider_transaction_id = p_request_id,
      updated_at = now()
  where id = p_payment_id and provider = 'doku' and status = 'pending';
  if not found then raise exception 'Data pembayaran DOKU tidak ditemukan atau sudah diproses.'; end if;
end;
$$;

create or replace function public.apply_doku_notification(
  p_order_number text,
  p_transaction_id text,
  p_transaction_status text,
  p_amount numeric,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
  v_status text := upper(coalesce(p_transaction_status, ''));
  v_next_payment text;
  v_is_paid boolean;
  v_is_expired boolean;
  v_stock_item record;
begin
  if coalesce(p_order_number, '') = '' or coalesce(p_transaction_id, '') = ''
     or p_amount is null or p_amount < 0 then
    raise exception 'Notifikasi pembayaran tidak lengkap.';
  end if;

  select * into v_order from public.orders
  where order_number = p_order_number and payment_method = 'doku_checkout'
  for update;
  if not found then raise exception 'Pesanan DOKU tidak ditemukan.'; end if;
  if p_amount <> v_order.total_amount then raise exception 'Nominal notifikasi berbeda dari total pesanan.'; end if;

  select * into v_payment from public.payments
  where order_id = v_order.id and provider = 'doku'
  for update;
  if not found then raise exception 'Catatan pembayaran DOKU tidak ditemukan.'; end if;

  -- DOKU Checkout supports retrying with another method; its FAILED event
  -- must not cancel the order or release its reserved stock.
  if v_status = 'FAILED' then
    return jsonb_build_object('order_number', v_order.order_number, 'payment_status', v_payment.status, 'ignored', true);
  end if;
  if v_status not in ('SUCCESS', 'PENDING', 'EXPIRED', 'TIMEOUT') then
    return jsonb_build_object('order_number', v_order.order_number, 'payment_status', v_payment.status, 'ignored', true);
  end if;

  v_is_paid := v_status = 'SUCCESS';
  v_is_expired := v_status in ('EXPIRED', 'TIMEOUT');
  v_next_payment := case when v_is_paid then 'paid' when v_is_expired then 'expired' else 'pending' end;

  if v_payment.status = 'paid' and not v_is_paid then
    return jsonb_build_object('order_number', v_order.order_number, 'payment_status', 'paid', 'order_status', v_order.status);
  end if;
  if v_payment.status = 'expired' and v_status = 'PENDING' then
    return jsonb_build_object('order_number', v_order.order_number, 'payment_status', 'expired', 'order_status', v_order.status);
  end if;

  if v_is_paid and v_order.status <> 'cancelled' and v_order.stock_deducted_at is null then
    if v_order.stock_reserved_at is null then raise exception 'Reservasi stok pesanan tidak ditemukan.'; end if;
    for v_stock_item in
      select variant_id, size_id, sum(quantity)::integer as quantity
      from public.order_items where order_id = v_order.id
      group by variant_id, size_id order by variant_id, size_id
    loop
      update public.inventory
      set stock_quantity = stock_quantity - v_stock_item.quantity,
          reserved_quantity = reserved_quantity - v_stock_item.quantity,
          updated_at = now()
      where variant_id = v_stock_item.variant_id and size_id = v_stock_item.size_id
        and stock_quantity >= v_stock_item.quantity and reserved_quantity >= v_stock_item.quantity;
      if not found then raise exception 'Stok yang dicadangkan tidak cocok. Periksa inventaris sebelum memproses pesanan.'; end if;
    end loop;
  end if;

  update public.payments
  set status = v_next_payment,
      provider_transaction_id = p_transaction_id,
      payment_method = nullif(p_payment_method, ''),
      paid_at = case when v_is_paid then coalesce(paid_at, now()) else paid_at end,
      updated_at = now()
  where id = v_payment.id;

  if v_is_paid then
    if v_order.status <> 'cancelled' then
      update public.orders
      set status = 'paid', payment_status = 'paid',
          paid_at = coalesce(paid_at, now()), confirmed_at = coalesce(confirmed_at, now()),
          stock_reserved_at = null, stock_deducted_at = coalesce(stock_deducted_at, now()), updated_at = now()
      where id = v_order.id;
    else
      update public.orders set payment_status = 'paid', paid_at = coalesce(paid_at, now()), updated_at = now()
      where id = v_order.id;
    end if;
  elsif v_is_expired and v_order.status <> 'cancelled' then
    update public.orders set status = 'cancelled', payment_status = 'rejected', updated_at = now()
    where id = v_order.id;
  elsif v_status = 'PENDING' and v_order.status <> 'cancelled' then
    update public.orders set status = 'awaiting_payment', payment_status = 'waiting_confirmation', updated_at = now()
    where id = v_order.id;
  end if;

  return jsonb_build_object(
    'order_number', v_order.order_number,
    'payment_status', v_next_payment,
    'order_status', case when v_is_paid and v_order.status = 'cancelled' then 'cancelled'
      when v_is_paid then 'paid' when v_is_expired then 'cancelled' else 'awaiting_payment' end
  );
end;
$$;

revoke all on function public.prepare_doku_order(uuid, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.save_doku_checkout_url(uuid, text, text) from public, anon, authenticated;
revoke all on function public.apply_doku_notification(text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.prepare_doku_order(uuid, jsonb, jsonb, jsonb, uuid) to service_role;
grant execute on function public.save_doku_checkout_url(uuid, text, text) to service_role;
grant execute on function public.apply_doku_notification(text, text, text, numeric, text) to service_role;

commit;
