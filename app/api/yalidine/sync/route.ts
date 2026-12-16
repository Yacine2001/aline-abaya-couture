import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_BASE = 'https://api.yalidine.app/v1';
const WILAYA_MIN = 1;
const WILAYA_MAX = 58;

// Rate-limit safety: one request at a time, ≥450 ms apart, with 429 back-off.
const YALIDINE_MIN_INTERVAL_MS = 450;
const YALIDINE_MAX_RETRIES = 3;
const YALIDINE_MAX_PAGES = 50;
const YALIDINE_RATE_LIMIT_MESSAGE = 'Limite de requêtes Yalidine atteinte — réessayez dans 1 minute';

/** Timestamp of the most recent Yalidine request (module scope → shared per isolate). */
let lastYalidineRequestAt = 0;

type CommuneEntry = { id: string | number; name: string; wilaya_id: number; has_stop_desk: boolean; is_deliverable: boolean };
type CenterEntry = { center_id: string; name_fr: string; name_ar: string; commune_name: string; address: string; wilaya_id: number };
type FeeEntry = { home: number | null; desk: number | null };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `Retry-After` in seconds (numeric or HTTP-date); default 5 s when absent, capped at 30 s. */
function parseRetryAfter(header: string | null): number {
  if (!header) return 5;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 30);
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) return Math.min(Math.max(0, (dateMs - Date.now()) / 1000), 30);
  return 5;
}

/**
 * Sequential, rate-limit-safe fetch against api.yalidine.app.
 * - Callers must await one yalidineFetch at a time — never fire them in parallel.
 * - Enforces a minimum 450 ms gap between consecutive requests.
 * - HTTP 429 → sleep `Retry-After` (default 5 s, capped 30 s) and retry, up to 3
 *   retries, then throws a clear rate-limit message.
 */
async function yalidineFetch(url: string, headers: Record<string, string>): Promise<Response> {
  let retries = 0;
  for (;;) {
    const gap = lastYalidineRequestAt + YALIDINE_MIN_INTERVAL_MS - Date.now();
    if (gap > 0) await sleep(gap);
    lastYalidineRequestAt = Date.now();

    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000), cache: 'no-store' });
    if (res.status !== 429) return res;

    retries += 1;
    if (retries > YALIDINE_MAX_RETRIES) throw new Error(YALIDINE_RATE_LIMIT_MESSAGE);
    await sleep(parseRetryAfter(res.headers.get('Retry-After')) * 1000);
  }
}

/** Next page URL when a payload reports `has_more` (follows `data.links.next` / `links.next`). */
function nextPageUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const nested = root.data && typeof root.data === 'object' && !Array.isArray(root.data)
    ? (root.data as Record<string, unknown>)
    : null;
  const scope = nested ?? root;
  if ((scope.has_more ?? root.has_more) !== true) return null;
  const links = (scope.links ?? root.links) as Record<string, unknown> | null | undefined;
  const next = links && typeof links === 'object' ? links.next : null;
  if (typeof next !== 'string' || next.length === 0) return null;
  if (/^https?:\/\//.test(next)) return next;
  return `${YALIDINE_BASE}${next.startsWith('/') ? '' : '/'}${next}`;
}

type FetchPagesOptions = { label: string; lenientStatuses?: number[] };

/**
 * Bulk pagination: GET `url`, then follow `data.links?.next` sequentially while
 * `has_more` is true — strictly one request at a time through yalidineFetch.
 */
async function fetchAllPages(url: string, headers: Record<string, string>, options: FetchPagesOptions): Promise<unknown[]> {
  const payloads: unknown[] = [];
  let nextUrl: string | null = url;
  let pages = 0;
  while (nextUrl && pages < YALIDINE_MAX_PAGES) {
    const res = await yalidineFetch(nextUrl, headers);
    if (!res.ok) {
      // Endpoint rejected on the first page (e.g. plan requires a filter) → treat as "no data".
      if (pages === 0 && options.lenientStatuses?.includes(res.status)) return payloads;
      const detail = await res.text().catch(() => '');
      throw new Error(`Yalidine ${options.label} request failed (HTTP ${res.status}).${detail ? ` ${detail.slice(0, 160)}` : ''}`);
    }
    const payload: unknown = await res.json().catch(() => null);
    payloads.push(payload);
    pages += 1;
    nextUrl = nextPageUrl(payload);
  }
  return payloads;
}

/** Step A — bulk delivery fees: GET /v1/fees/?from_wilaya_id=N, following pagination. */
async function fetchAllFees(senderWilayaId: number, headers: Record<string, string>): Promise<Map<number, FeeEntry>> {
  const payloads = await fetchAllPages(`${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}`, headers, {
    label: 'fees',
    lenientStatuses: [400, 404, 422],
  });
  const out = new Map<number, FeeEntry>();
  for (const payload of payloads) collectFees(payload, out);
  return out;
}

/**
 * Yalidine returns either a JSON array, an object keyed by record id, or a
 * paginated envelope `{ data: [...] }` — normalise all three.
 */
function entries(data: unknown): [string | null, Record<string, unknown>][] {
  if (Array.isArray(data)) return data.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object').map((v) => [null, v]);
  if (data && typeof data === 'object') {
    const root = data as Record<string, unknown>;
    if (Array.isArray(root.data)) return entries(root.data);
    return Object.entries(root)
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
function commuteFeeValues(perCommune: unknown, field: 'express_home' | 'express_desk'): number[] {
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
  if (home == null) home = median(commuteFeeValues(rec.per_commune, 'express_home'));
  if (desk == null) desk = median(commuteFeeValues(rec.per_commune, 'express_desk'));
  return { home, desk };
}

/**
 * Walks /v1/fees/ payloads into a wilaya_id → fees map. Accepts:
 *   - an array of wilaya objects,
 *   - an object keyed by wilaya id (`{ "16": { … } }`),
 *   - a paginated envelope `{ data: [...] }`,
 *   - a single wilaya object.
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
  let communesByWilaya: Map<number, CommuneEntry[]>;
  let centersByWilaya: Map<number, CenterEntry[]>;
  let feesByWilaya: Map<number, FeeEntry>;
  try {
    // Step A — bulk delivery fees from /v1/fees/ (paginated; /v1/deliveryfees/ is retired → HTTP 410).
    feesByWilaya = await fetchAllFees(senderWilayaId, headers);

    // Step B — official communes (paginated). Strictly sequential: never Promise.all against api.yalidine.app.
    const communePayloads = await fetchAllPages(`${YALIDINE_BASE}/communes/?page_size=2000`, headers, { label: 'communes' });

    // Step C — Stop Desk agencies (paginated).
    const centerPayloads = await fetchAllPages(`${YALIDINE_BASE}/centers/?page_size=500`, headers, { label: 'centers' });

    // Group communes by wilaya_id → { id, name, has_stop_desk, is_deliverable }
    communesByWilaya = new Map<number, CommuneEntry[]>();
    for (const payload of communePayloads) {
      for (const [key, value] of entries(payload)) {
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
    }

    // Group stop desks by wilaya_id → { center_id, name_fr, name_ar, commune_name, address }
    centersByWilaya = new Map<number, CenterEntry[]>();
    for (const payload of centerPayloads) {
      for (const [key, value] of entries(payload)) {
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
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Yalidine request failed.';
    // Surface the dedicated rate-limit message as HTTP 429 so the admin can retry in a minute.
    return NextResponse.json({ error: message }, { status: message === YALIDINE_RATE_LIMIT_MESSAGE ? 429 : 502 });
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

  // Single batch upsert of all 58 wilayas.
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
