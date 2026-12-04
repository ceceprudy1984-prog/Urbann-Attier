import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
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
    const clientId = String(body?.clientId ?? "");
    const sessionId = Number(body?.sessionId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkoutToken)
      || !/^\d+\.\d+$/.test(clientId)
      || !Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return jsonResponse({ error: "Konteks Analytics checkout tidak valid." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("Konfigurasi Supabase server belum tersedia.");

    const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await client.from("ga4_checkout_contexts").upsert({
      checkout_token: checkoutToken,
      client_id: clientId,
      session_id: sessionId,
      updated_at: new Date().toISOString(),
    }, { onConflict: "checkout_token" });
    if (error) throw error;
    return jsonResponse({ saved: true });
  } catch (error) {
    console.error("capture-ga4-checkout failed:", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "Data Analytics checkout belum dapat disimpan." }, 500);
  }
});
