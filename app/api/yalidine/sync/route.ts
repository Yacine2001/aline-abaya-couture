import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_BASE = 'https://api.yalidine.app/v1';
const WILAYA_MIN = 1;
const WILAYA_MAX = 58;

// Rate-limit safety: one request at a time, ≥450 ms apart, quota-aware back-off.
const YALIDINE_MIN_INTERVAL_MS = 450;
const YALIDINE_MAX_PAGES = 50;
/** Paused before any subsequent call when `second-quota-left` is ≤ 1. */
const SECOND_QUOTA_PAUSE_MS = 1200;
/** Pause between /v1/communes/ pages (page_size=1000). */
const COMMUNES_PAGE_PAUSE_MS = 1100;
const RATE_LIMITED_RETRY_SECONDS = 60;

/** Timestamp of the most recent Yalidine request (module scope → shared per isolate). */
let lastYalidineRequestAt = 0;

type Quotas = {
  second_quota_left: number | null;
  minute_quota_left: number | null;
  hour_quota_left: number | null;
  day_quota_left: number | null;
};

type CommuneEntry = { id: string | number; name: string; wilaya_id: number; has_stop_desk: boolean; is_deliverable: boolean };
type CenterEntry = { center_id: string; name_fr: string; name_ar: string; commune_name: string; address: string; wilaya_id: number };
type FeeEntry = { home: number | null; desk: number | null };

/** Structured rate-limit outcome — converted to `{ ok: false, rate_limited: true, … }` by POST(). */
class YalidineRateLimitedError extends Error {
  readonly url: string;
  readonly quotas: Quotas;
  constructor(url: string, quotas: Quotas) {
    super('Yalidine rate limit reached');
    this.name = 'YalidineRateLimitedError';
    this.url = url;
    this.quotas = quotas;
  }
}

/** Supabase write failures surface as HTTP 500 (not 502). */
class SyncDbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncDbError';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Yalidine's custom rate-limit headers. `Headers.get` is case-insensitive, so
 * `second-quota-left` / `Second-Quota-Left` … are all read the same way.
 */
function readQuotas(res: Response): Quotas {
  const read = (name: string): number | null => {
    const raw = res.headers.get(name);
    if (raw == null || raw.trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  return {
    second_quota_left: read('second-quota-left'),
    minute_quota_left: read('minute-quota-left'),
    hour_quota_left: read('hour-quota-left'),
    day_quota_left: read('day-quota-left'),
  };
}

/**
 * Quota-aware, rate-limit-safe fetch against api.yalidine.app.
 * - Callers must await one yalidineFetch at a time — never fire them in parallel.
 * - Enforces a minimum 450 ms gap between consecutive requests.
 * - After EVERY response the quota headers are read: if `second-quota-left` is
 *   ≤ 1 the helper sleeps 1200 ms before any subsequent call.
 * - If `minute-quota-left` is 0, or Yalidine answers HTTP 429, it logs the exact
 *   endpoint URL + quota headers and throws YalidineRateLimitedError, which POST()
 *   turns into `{ ok: false, rate_limited: true, retry_in_seconds: 60, quotas }`.
 */
async function yalidineFetch(url: string, headers: Record<string, string>): Promise<Response> {
  const gap = lastYalidineRequestAt + YALIDINE_MIN_INTERVAL_MS - Date.now();
  if (gap > 0) await sleep(gap);
  lastYalidineRequestAt = Date.now();

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000), cache: 'no-store' });
  const quotas = readQuotas(res);

  const rateLimited = res.status === 429 || quotas.minute_quota_left === 0;
  if (rateLimited) {
    // Exact endpoint + quota headers, so we can see which endpoint hit the limit.
    console.error(`[yalidine] rate limit on ${url} (HTTP ${res.status}) — quotas: ${JSON.stringify(quotas)}`);
    throw new YalidineRateLimitedError(url, quotas);
  }

  // Nearly exhausted per-second quota → pause before any subsequent call.
  if (quotas.second_quota_left != null && quotas.second_quota_left <= 1) await sleep(SECOND_QUOTA_PAUSE_MS);

  return res;
}

/** Next page URL when a payload reports `has_more` (follows `links.next` / `data.links.next`). */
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

type FetchPagesOptions = { label: string; lenientStatuses?: number[]; pauseBetweenPagesMs?: number };

/**
 * Bulk pagination: GET `url`, then follow `links.next` sequentially while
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
    if (nextUrl && options.pauseBetweenPagesMs) await sleep(options.pauseBetweenPagesMs);
  }
  return payloads;
}

/** Yalidine returns a JSON array, an object keyed by record id, or a paginated `{ data: [...] }` envelope. */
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
 * Commune list embedded in a /v1/fees/ wilaya record's `per_commune` — extracted
 * at the same time as the tariffs (array or id-keyed object of commune entries).
 */
function communesFromPerCommune(perCommune: unknown, wilayaId: number): CommuneEntry[] {
  const pairs: [string | null, Record<string, unknown>][] = Array.isArray(perCommune)
    ? perCommune.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object').map((v) => [null, v])
    : perCommune && typeof perCommune === 'object'
      ? Object.entries(perCommune).filter(([, v]) => !!v && typeof v === 'object') as [string, Record<string, unknown>][]
      : [];
  const out: CommuneEntry[] = [];
  for (const [key, e] of pairs) {
    const rawName = e.name ?? e.commune_name ?? e.commune;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const rawId = e.commune_id ?? e.id ?? key;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
    if (id == null || String(id).trim() === '' || !name) continue;
    out.push({
      id,
      name,
      wilaya_id: wilayaId,
      has_stop_desk: Boolean(e.has_stop_desk ?? e.is_stopdesk),
      is_deliverable: e.is_deliverable === undefined ? true : Boolean(e.is_deliverable),
    });
  }
  return out;
}

/**
 * Walks /v1/fees/ payloads into a wilaya_id → fees map (and, when present, a
 * wilaya_id → communes map extracted from `per_commune`). Accepts:
 *   - an array of wilaya objects,
 *   - an object keyed by wilaya id (`{ "16": { … } }`),
 *   - a paginated envelope `{ data: [...] }`,
 *   - a single wilaya object.
 */
function collectFees(data: unknown, outFees: Map<number, FeeEntry>, outCommunes?: Map<number, CommuneEntry[]>, keyHint?: number): void {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    data.forEach((item) => collectFees(item, outFees, outCommunes));
    return;
  }
  const rec = data as Record<string, unknown>;
  const looksLikeWilaya =
    'wilaya_id' in rec || 'express_home' in rec || 'express_desk' in rec ||
    'home_fee' in rec || 'desk_fee' in rec || 'per_commune' in rec;
  if (looksLikeWilaya) {
    const id = Number(rec.wilaya_id ?? keyHint);
    if (Number.isFinite(id) && id >= WILAYA_MIN && id <= WILAYA_MAX) {
      outFees.set(id, extractFees(rec));
      if (outCommunes && rec.per_commune != null) {
        const list = communesFromPerCommune(rec.per_commune, id);
        if (list.length > 0) outCommunes.set(id, list);
      }
    }
    return;
  }
  for (const [k, child] of Object.entries(rec)) {
    const parsedKey = Number(k);
    collectFees(child, outFees, outCommunes, Number.isFinite(parsedKey) ? parsedKey : undefined);
  }
}

export async function POST(request: Request) {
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
  const step = new URL(request.url).searchParams.get('step');

  const selectRates = async () => {
    const { data, error } = await supabase
      .from('shipping_rates')
      .select('wilaya_code, wilaya_id, home_fee_dzd, stopdesk_fee_dzd, communes, stopdesks')
      .order('wilaya_code');
    if (error) throw new SyncDbError(error.message);
    return data ?? [];
  };

  const upsertRows = async (rows: Record<string, unknown>[]) => {
    if (rows.length === 0) return;
    const { error } = await supabase.from('shipping_rates').upsert(rows, { onConflict: 'wilaya_code' });
    if (error) throw new SyncDbError(error.message);
  };

  // Step 1 — fees: ONLY GET /v1/fees/?from_wilaya_id=N (no per-wilaya to_wilaya_id loop).
  const runFeesStep = async () => {
    const payloads = await fetchAllPages(`${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}`, headers, {
      label: 'fees',
      lenientStatuses: [400, 404, 422],
    });
    const fees = new Map<number, FeeEntry>();
    const feesCommunes = new Map<number, CommuneEntry[]>();
    for (const payload of payloads) collectFees(payload, fees, feesCommunes);

    const rates = await selectRates();
    const rows = rates.map((r) => {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      const fee = fees.get(wid);
      const communeList = feesCommunes.get(wid);
      return {
        wilaya_code: r.wilaya_code,
        home_fee_dzd: fee?.home != null ? fee.home : Number(r.home_fee_dzd) || 0,
        stopdesk_fee_dzd: fee?.desk != null ? fee.desk : Number(r.stopdesk_fee_dzd) || 0,
        // per_commune commune list extracted at the same time — only when present.
        communes: communeList && communeList.length > 0 ? communeList : ((r.communes as unknown[]) ?? []),
      };
    });
    await upsertRows(rows);
    return {
      step: 'fees',
      wilayas_synced: rows.length,
      fees_synced: fees.size,
      communes_synced: Array.from(feesCommunes.values()).reduce((sum, list) => sum + list.length, 0),
    };
  };

  // Step 2 — centers: ONLY GET /v1/centers/?page_size=500, following links.next while has_more.
  const runCentersStep = async () => {
    const payloads = await fetchAllPages(`${YALIDINE_BASE}/centers/?page_size=500`, headers, { label: 'centers' });

    const centersByWilaya = new Map<number, CenterEntry[]>();
    for (const payload of payloads) {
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

    const rates = await selectRates();
    const rows = rates.map((r) => {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      return {
        wilaya_code: r.wilaya_code,
        stopdesks: centersByWilaya.get(wid) ?? ((r.stopdesks as unknown[]) ?? []),
      };
    });
    await upsertRows(rows);
    return {
      step: 'centers',
      wilayas_synced: rows.length,
      centers_synced: rows.reduce((sum, r) => sum + (Array.isArray(r.stopdesks) ? r.stopdesks.length : 0), 0),
    };
  };

  // Step 3 — communes: GET /v1/communes/?page_size=1000, links.next with 1100 ms pause
  // between pages; stamps courier_settings.last_synced_at.
  const runCommunesStep = async () => {
    const payloads = await fetchAllPages(`${YALIDINE_BASE}/communes/?page_size=1000`, headers, {
      label: 'communes',
      pauseBetweenPagesMs: COMMUNES_PAGE_PAUSE_MS,
    });

    const communesByWilaya = new Map<number, CommuneEntry[]>();
    for (const payload of payloads) {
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

    const rates = await selectRates();
    const rows = rates.map((r) => {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      return {
        wilaya_code: r.wilaya_code,
        communes: communesByWilaya.get(wid) ?? ((r.communes as unknown[]) ?? []),
      };
    });
    await upsertRows(rows);

    const { error: settingsError } = await supabase
      .from('courier_settings')
      .update({ last_synced_at: new Date().toISOString() })
      .eq('id', 1);
    if (settingsError) throw new SyncDbError(settingsError.message);

    return {
      step: 'communes',
      wilayas_synced: rows.length,
      communes_synced: rows.reduce((sum, r) => sum + (Array.isArray(r.communes) ? r.communes.length : 0), 0),
    };
  };

  try {
    if (step === 'fees') return NextResponse.json({ ok: true, ...(await runFeesStep()) });
    if (step === 'centers') return NextResponse.json({ ok: true, ...(await runCentersStep()) });
    if (step === 'communes') return NextResponse.json({ ok: true, ...(await runCommunesStep()) });
    if (step) {
      return NextResponse.json({ ok: false, error: `Unknown step "${step}". Use ?step=fees, ?step=centers or ?step=communes.` }, { status: 400 });
    }
    // No step → all three sequentially (single-shot compatibility).
    await runFeesStep();
    const centers = await runCentersStep();
    const communes = await runCommunesStep();
    return NextResponse.json({
      ok: true,
      wilayas_synced: communes.wilayas_synced,
      communes_synced: communes.communes_synced,
      centers_synced: centers.centers_synced,
    });
  } catch (error) {
    if (error instanceof YalidineRateLimitedError) {
      return NextResponse.json(
        { ok: false, rate_limited: true, retry_in_seconds: RATE_LIMITED_RETRY_SECONDS, quotas: error.quotas },
        { status: 429 },
      );
    }
    if (error instanceof SyncDbError) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'Yalidine request failed.' }, { status: 502 });
  }
}
