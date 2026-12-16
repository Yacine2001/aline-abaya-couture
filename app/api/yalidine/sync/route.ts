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

/** Numeric field helper for Yalidine fee payloads. */
function toNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Midpoint of a numeric list — used for per_commune fee fallbacks; null when empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Numeric express_home / express_desk values from a per_commune array or id-keyed object. */
function communeFeeValues(perCommune: unknown, field: 'express_home' | 'express_desk'): number[] {
  const list = Array.isArray(perCommune)
    ? perCommune
    : perCommune && typeof perCommune === 'object'
      ? Object.values(perCommune as Record<string, unknown>)
      : [];
  return list
    .map((entry) => (entry && typeof entry === 'object' ? toNumber((entry as Record<string, unknown>)[field]) : null))
    .filter((n): n is number => n != null);
}

/**
 * Per-wilaya tariff extraction for /v1/fees/:
 * top-level express_home/home_fee + express_desk/desk_fee, falling back to the
 * median of the per_commune fees when the wilaya-level field is null.
 */
function extractFees(rec: Record<string, unknown>): FeeEntry {
  let home = toNumber(rec.express_home) ?? toNumber(rec.home_fee);
  let desk = toNumber(rec.express_desk) ?? toNumber(rec.desk_fee);
  if (home == null) home = median(communeFeeValues(rec.per_commune, 'express_home'));
  if (desk == null) desk = median(communeFeeValues(rec.per_commune, 'express_desk'));
  return { home, desk };
}

/**
 * Walks /v1/fees/ payloads into a wilaya_id → fees map. Accepts:
 *   - an array of wilaya objects,
 *   - an object keyed by wilaya id (`{ "16": { … } }`),
 *   - a single wilaya object (the `to_wilaya_id=N` response shape).
 */
function collectFees(data: unknown, out: Map<number, FeeEntry>, keyHint?: number): void {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    data.forEach((item) => collectFees(item, out));
    return;
  }
  const rec = data as Record<string, unknown>;
  const looksLikeWilaya =
    'wilaya_id' in rec || 'express_home' in rec || 'express_desk' in rec ||
    'home_fee' in rec || 'desk_fee' in rec || 'per_commune' in rec;
  if (looksLikeWilaya) {
    const id = Number(rec.wilaya_id ?? keyHint);
    if (Number.isFinite(id) && id >= WILAYA_MIN && id <= WILAYA_MAX) out.set(id, extractFees(rec));
    return;
  }
  for (const [k, child] of Object.entries(rec)) {
    const parsedKey = Number(k);
    collectFees(child, out, Number.isFinite(parsedKey) ? parsedKey : undefined);
  }
}

/** One-shot fees fetch: GET /v1/fees/?from_wilaya_id=N (replacement for the retired /v1/deliveryfees/). */
async function fetchFeesOnce(senderWilayaId: number, headers: Record<string, string>): Promise<Map<number, FeeEntry>> {
  const out = new Map<number, FeeEntry>();
  const res = await fetch(`${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' });
  if (res.ok) {
    const data = await res.json().catch(() => null);
    collectFees(data, out);
    return out;
  }
  // Some Yalidine plans require an explicit to_wilaya_id — treat as empty so the caller batches.
  if ([400, 404, 422].includes(res.status)) return out;
  throw new Error(`Yalidine fees request failed (HTTP ${res.status}).`);
}

/** Fallback for plans that require to_wilaya_id: fetch wilayas 1..58 in parallel batches of 10 (rate-limit friendly). */
async function fetchFeesInBatches(senderWilayaId: number, headers: Record<string, string>): Promise<Map<number, FeeEntry>> {
  const out = new Map<number, FeeEntry>();
  for (let start = WILAYA_MIN; start <= WILAYA_MAX; start += 10) {
    const ids = Array.from({ length: Math.min(10, WILAYA_MAX - start + 1) }, (_, i) => start + i);
    const results = await Promise.all(ids.map(async (toWilayaId) => {
      const res = await fetch(`${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}&to_wilaya_id=${toWilayaId}`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' });
      if (!res.ok) return null; // one missing wilaya must not fail the whole sync
      const data = await res.json().catch(() => null);
      const fees = new Map<number, FeeEntry>();
      collectFees(data, fees, toWilayaId);
      return fees;
    }));
    results.forEach((fees) => fees?.forEach((value, key) => out.set(key, value)));
    if (start + 10 <= WILAYA_MAX) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return out;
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
  let communesRaw: unknown;
  let centersRaw: unknown;
  let feesByWilaya: Map<number, FeeEntry>;
  try {
    const [communesRes, centersRes] = await Promise.all([
      fetch(`${YALIDINE_BASE}/communes/?page_size=2000`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' }),
      fetch(`${YALIDINE_BASE}/centers/?page_size=500`, { headers, signal: AbortSignal.timeout(25000), cache: 'no-store' }),
    ]);
    if (!communesRes.ok) return NextResponse.json({ error: `Yalidine communes request failed (HTTP ${communesRes.status}).` }, { status: 502 });
    if (!centersRes.ok) return NextResponse.json({ error: `Yalidine centers request failed (HTTP ${centersRes.status}).` }, { status: 502 });
    [communesRaw, centersRaw] = await Promise.all([communesRes.json(), centersRes.json()]);

    // 1) Per-wilaya delivery fees from /v1/fees/ — /v1/deliveryfees/ is retired (HTTP 410 Gone)
    feesByWilaya = await fetchFeesOnce(senderWilayaId, headers);
    if (feesByWilaya.size === 0) feesByWilaya = await fetchFeesInBatches(senderWilayaId, headers);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Yalidine request failed.' }, { status: 502 });
  }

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
