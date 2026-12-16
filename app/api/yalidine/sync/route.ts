import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_BASE = 'https://api.yalidine.app/v1';
const WILAYA_MIN = 1;
const WILAYA_MAX = 58;

type CommuneEntry = { id: string | number; name: string; wilaya_id: number; has_stop_desk: boolean; is_deliverable: boolean };
type CenterEntry = { center_id: string; name_fr: string; name_ar: string; commune_name: string; address: string; wilaya_id: number };
type FeeEntry = { home: number | null; desk: number | null };

/** Yalidine returns either a JSON array or an object keyed by record id — normalise both. */
function entries(data: unknown): [string | null, Record<string, unknown>][] {
  if (Array.isArray(data)) return data.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object').map((v) => [null, v]);
  if (data && typeof data === 'object') {
    return Object.entries(data as Record<string, unknown>)
      .filter(([, v]) => !!v && typeof v === 'object')
      .map(([k, v]) => [k, v as Record<string, unknown>]);
  }
  return [];
}

/** Walks deliveryfees payloads (flat, nested-by-wilaya, or array) into a wilaya_id → fees map. */
function collectFees(node: unknown, out: Map<number, FeeEntry>, keyHint?: string): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((child) => collectFees(child, out));
    return;
  }
  const rec = node as Record<string, unknown>;
  const home = Number(rec.home_fee ?? rec.home_price ?? Number.NaN);
  const desk = Number(rec.desk_fee ?? rec.desk_price ?? Number.NaN);
  if (Number.isFinite(home) || Number.isFinite(desk)) {
    const id = Number(rec.wilaya_id ?? rec.id ?? keyHint);
    if (Number.isFinite(id) && id >= WILAYA_MIN && id <= WILAYA_MAX) {
      out.set(id, { home: Number.isFinite(home) ? home : null, desk: Number.isFinite(desk) ? desk : null });
    }
    return;
  }
  for (const [k, child] of Object.entries(rec)) collectFees(child, out, k);
}

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: 'Supabase server authentication is not configured.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const { apiId, apiToken } = await getYalidineEnv();
  if (!apiId || !apiToken) {
    return NextResponse.json({ error: 'Yalidine is not configured: YALIDINE_API_ID / YALIDINE_API_TOKEN are missing.' }, { status: 503 });
  }

  const { data: settings } = await supabase.from('courier_settings').select('sender_wilaya_id').eq('id', 1).maybeSingle();
  const senderWilayaId = Number(settings?.sender_wilaya_id) || 16;

  const headers = { 'X-API-ID': apiId, 'X-API-TOKEN': apiToken, Accept: 'application/json' };
  let feesRaw: unknown;
  let communesRaw: unknown;
  let centersRaw: unknown;
  try {
    const [feesRes, communesRes, centersRes] = await Promise.all([
      fetch(`${YALIDINE_BASE}/deliveryfees/?from_wilaya_id=${senderWilayaId}`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' }),
      fetch(`${YALIDINE_BASE}/communes/?page_size=2000`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' }),
      fetch(`${YALIDINE_BASE}/centers/?page_size=500`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' }),
    ]);
    if (!feesRes.ok) return NextResponse.json({ error: `Yalidine deliveryfees request failed (HTTP ${feesRes.status}).` }, { status: 502 });
    if (!communesRes.ok) return NextResponse.json({ error: `Yalidine communes request failed (HTTP ${communesRes.status}).` }, { status: 502 });
    if (!centersRes.ok) return NextResponse.json({ error: `Yalidine centers request failed (HTTP ${centersRes.status}).` }, { status: 502 });
    [feesRaw, communesRaw, centersRaw] = await Promise.all([feesRes.json(), communesRes.json(), centersRes.json()]);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Yalidine request failed.' }, { status: 502 });
  }

  // 1) Per-wilaya delivery fees (from the configured sender wilaya)
  const feesByWilaya = new Map<number, FeeEntry>();
  collectFees(feesRaw, feesByWilaya);

  // 2) Official communes grouped by wilaya_id
  const communesByWilaya = new Map<number, CommuneEntry[]>();
  for (const [key, value] of entries(communesRaw)) {
    const id = Number(value.wilaya_id ?? key);
    if (!Number.isFinite(id) || id < WILAYA_MIN || id > WILAYA_MAX) continue;
    const name = String(value.name ?? '').trim();
    if (!name) continue;
    const list = communesByWilaya.get(id) ?? [];
    list.push({
      id: (value.id ?? key ?? list.length + 1) as string | number,
      name,
      wilaya_id: id,
      has_stop_desk: Boolean(value.has_stop_desk),
      is_deliverable: value.is_deliverable === undefined ? true : Boolean(value.is_deliverable),
    });
    communesByWilaya.set(id, list);
  }

  // 3) Stop Desk agencies grouped by wilaya_id
  const centersByWilaya = new Map<number, CenterEntry[]>();
  for (const [key, value] of entries(centersRaw)) {
    const id = Number(value.wilaya_id ?? key);
    if (!Number.isFinite(id) || id < WILAYA_MIN || id > WILAYA_MAX) continue;
    const name = String(value.name_fr ?? value.name ?? '').trim();
    const centerId = String(value.center_id ?? value.id ?? key ?? '').trim();
    if (!name || !centerId) continue;
    const list = centersByWilaya.get(id) ?? [];
    list.push({
      center_id: centerId,
      name_fr: name,
      name_ar: String(value.name_ar ?? value.name ?? name).trim() || name,
      commune_name: String(value.commune_name ?? '').trim(),
      address: String(value.address ?? '').trim(),
      wilaya_id: id,
    });
    centersByWilaya.set(id, list);
  }

  const { data: rates, error: ratesError } = await supabase
    .from('shipping_rates')
    .select('wilaya_code, wilaya_id, home_fee_dzd, stopdesk_fee_dzd, communes, stopdesks')
    .order('wilaya_code');
  if (ratesError) return NextResponse.json({ error: ratesError.message }, { status: 500 });

  const rows = (rates ?? []).map((r) => {
    const wid = Number(r.wilaya_id ?? r.wilaya_code);
    const fee = feesByWilaya.get(wid);
    return {
      wilaya_code: r.wilaya_code,
      home_fee_dzd: fee?.home != null ? fee.home : Number(r.home_fee_dzd) || 0,
      stopdesk_fee_dzd: fee?.desk != null ? fee.desk : Number(r.stopdesk_fee_dzd) || 0,
      communes: (communesByWilaya.get(wid) ?? (r.communes as unknown[]) ?? []) as unknown[],
      stopdesks: (centersByWilaya.get(wid) ?? (r.stopdesks as unknown[]) ?? []) as unknown[],
    };
  });

  if (rows.length > 0) {
    const { error: upsertError } = await supabase.from('shipping_rates').upsert(rows, { onConflict: 'wilaya_code' });
    if (upsertError) return NextResponse.json({ error: upsertError.message }, { status: 500 });
  }

  const { error: settingsError } = await supabase
    .from('courier_settings')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', 1);
  if (settingsError) return NextResponse.json({ error: settingsError.message }, { status: 500 });

  const communesSynced = rows.reduce((sum, r) => sum + (Array.isArray(r.communes) ? r.communes.length : 0), 0);
  const centersSynced = rows.reduce((sum, r) => sum + (Array.isArray(r.stopdesks) ? r.stopdesks.length : 0), 0);

  return NextResponse.json({
    ok: true,
    wilayas_synced: rows.length,
    communes_synced: communesSynced,
    centers_synced: centersSynced,
  });
}
