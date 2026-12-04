import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version, x-supabase-auth-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Metode permintaan tidak didukung." }, 405);

  try {
    const body = await request.json();
    const checkoutToken = String(body?.checkoutToken ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkoutToken)) {
      return jsonResponse({ error: "Sesi pembayaran tidak valid." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) throw new Error("Konfigurasi status pembayaran belum tersedia.");

    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: order, error } = await client
      .from("orders")
      .select("order_number,status,payment_status,total_amount")
      .eq("checkout_token", checkoutToken)
      .eq("payment_method", "doku_checkout")
      .maybeSingle();

    if (error) throw error;
    if (!order) return jsonResponse({ error: "Pesanan untuk sesi pembayaran ini tidak ditemukan." }, 404);

    return jsonResponse({
      orderNumber: order.order_number,
      orderStatus: order.status,
      paymentStatus: order.payment_status,
      amount: Number(order.total_amount),
    });
  } catch (error) {
    console.error("DOKU payment status lookup failed:", error instanceof Error ? error.message : "unknown error");
    return jsonResponse({ error: "Status pembayaran belum dapat diperiksa. Coba lagi beberapa saat." }, 500);
  }
});
