import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_BASE = 'https://api.yalidine.app/v1';
const WILAYA_MIN = 1;
const WILAYA_MAX = 58;

// Rate-limit safety: one request at a time, ≥450 ms apart, quota-aware back-off.
const YALIDINE_MIN_INTERVAL_MS = 450;
/** Paused before any subsequent call when `second-quota-left` is ≤ 1. */
const SECOND_QUOTA_PAUSE_MS = 1200;
const RATE_LIMITED_RETRY_SECONDS = 60;

/** Timestamp of the most recent Yalidine request (module scope → shared per isolate). */
let lastYalidineRequestAt = 0;

type Quotas = {
  second_quota_left: number | null;
  minute_quota_left: number | null;
  hour_quota_left: number | null;
  day_quota_left: number | null;
};

/** Commune entry extracted from a /v1/fees/ `per_commune` record. */
type FeesCommuneEntry = { id: string | number; name: string; home_fee: number | null; desk_fee: number | null };
/** Commune entry from the /v1/communes/ fallback endpoint. */
type CommuneEntry = { id: string | number; name: string; wilaya_id: number; has_stop_desk: boolean; is_deliverable: boolean };
type CenterEntry = { center_id: string; name_fr: string; name_ar: string; commune_name: string; address: string; wilaya_id: number };
type FeeEntry = { home: number | null; desk: number | null };

/**
 * Structured rate-limit outcome carrying an exact diagnostic message, e.g.
 * `Limite Yalidine sur /v1/centers (minute-quota-left: 0, hour-quota-left: 41)`,
 * so a 1-minute cooldown is distinguishable from an hourly quota exhaustion.
 */
class YalidineRateLimitedError extends Error {
  readonly url: string;
  readonly quotas: Quotas;
  constructor(url: string, quotas: Quotas) {
    super(rateLimitMessage(url, quotas));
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

/** Exact endpoint path + minute/hour quota values for the JSON error response. */
function rateLimitMessage(url: string, quotas: Quotas): string {
  let path = url;
  try {
    path = new URL(url).pathname.replace(/\/$/, '') || '/';
  } catch {
    // keep the raw URL when it cannot be parsed
  }
  return `Limite Yalidine sur ${path} (minute-quota-left: ${quotas.minute_quota_left ?? 'n/a'}, hour-quota-left: ${quotas.hour_quota_left ?? 'n/a'})`;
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
 * - HTTP 429 (or `minute-quota-left` = 0) → logs the exact endpoint URL + quota
 *   headers server-side and throws YalidineRateLimitedError, which POST() turns
 *   into `{ ok: false, rate_limited: true, retry_in_seconds: 60, quotas, error }`
 *   where `error` pinpoints the endpoint and the minute/hour quota values.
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

/** Page number to request next, or null when the payload has no further page. */
function nextPageNumber(payload: unknown, currentPage: number): number | null {
  const next = nextPageUrl(payload);
  if (!next) return null;
  try {
    const parsed = Number(new URL(next).searchParams.get('page'));
    if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  } catch {
    // fall through to currentPage + 1
  }
  return currentPage + 1;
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

type FeesParseShape = 'keyed' | 'data-array' | 'array' | 'single' | 'empty';

type FeesParseResult = {
  fees: Map<number, FeeEntry>;
  communes: Map<number, FeesCommuneEntry[]>;
  shape: FeesParseShape;
  rawSample: string[];
  seen: number;
  noPrice: number;
  skippedNoId: number;
};

/** Most frequent positive value (ties resolved to the smallest), null when empty. */
function modeOrMin(values: number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 0;
  counts.forEach((c, v) => {
    if (c > bestCount || (best !== null && c === bestCount && v < best)) {
      best = v;
      bestCount = c;
    }
  });
  return best;
}

/** Push finite values > 0 — the only prices we trust from Yalidine. */
function collectPositive(out: number[], ...values: unknown[]): void {
  for (const v of values) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
}

/** Destination wilaya id from `wilaya_id` or `to_wilaya_id`, range-checked 1..58. */
function wilayaIdOf(rec: Record<string, unknown>): number | null {
  const id = Number(rec.wilaya_id ?? rec.to_wilaya_id);
  return Number.isFinite(id) && id >= WILAYA_MIN && id <= WILAYA_MAX ? id : null;
}

function looksLikeWilayaRecord(rec: Record<string, unknown>): boolean {
  return 'wilaya_id' in rec || 'to_wilaya_id' in rec || 'per_commune' in rec ||
    'express_home' in rec || 'home_fee' in rec || 'express_desk' in rec || 'desk_fee' in rec;
}

/**
 * Normalises every /v1/fees/ shape — an object keyed by destination wilaya id
 * (`"1"`..`"58"`), a `{ data: [...] }` envelope, a plain array of wilaya objects
 * (each with `wilaya_id` or `to_wilaya_id`), or a single wilaya object — then,
 * for each destination wilaya:
 *   const communesList = Array.isArray(w.per_commune) ? w.per_commune : Object.values(w.per_commune || {});
 * - home = most frequent (mode, ties → smallest) positive value among the
 *   communes' express_home plus w.express_home / w.home_fee
 * - desk = same over express_desk plus w.express_desk / w.desk_fee
 * - communes = [{ id: commune_id, name: commune_name, home_fee, desk_fee }]
 * Never invents a price: unparsed wilayas stay null so the caller keeps the
 * existing database values instead of falling back to a hardcoded default.
 */
function parseFeesPayload(payload: unknown): FeesParseResult {
  const result: FeesParseResult = {
    fees: new Map(),
    communes: new Map(),
    shape: 'empty',
    rawSample: [],
    seen: 0,
    noPrice: 0,
    skippedNoId: 0,
  };

  let pairs: [number | null, Record<string, unknown>][] = [];
  if (Array.isArray(payload)) {
    result.shape = 'array';
    pairs = payload
      .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
      .map((rec): [number | null, Record<string, unknown>] => [wilayaIdOf(rec), rec]);
  } else if (payload && typeof payload === 'object') {
    const root = payload as Record<string, unknown>;
    if (Array.isArray(root.data)) {
      result.shape = 'data-array';
      pairs = root.data
        .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
        .map((rec): [number | null, Record<string, unknown>] => [wilayaIdOf(rec), rec]);
    } else if (root.data && typeof root.data === 'object') {
      // Nested envelope ({ data: { "1": {…}, … } }) → recurse into it.
      return parseFeesPayload(root.data);
    } else if (looksLikeWilayaRecord(root)) {
      result.shape = 'single';
      pairs = [[wilayaIdOf(root), root]];
    } else {
      result.shape = 'keyed';
      pairs = Object.entries(root)
        .filter(([, v]) => !!v && typeof v === 'object')
        .map(([k, v]): [number | null, Record<string, unknown>] => [
          wilayaIdOf(v as Record<string, unknown>) ?? (Number.isInteger(Number(k)) ? Number(k) : null),
          v as Record<string, unknown>,
        ])
        .filter(([id]) => id != null);
    }
  }
  if (pairs.length === 0) result.shape = 'empty';
  if (pairs.length > 0) result.rawSample = Object.keys(pairs[0][1]);

  for (const [pairId, rec] of pairs) {
    const id = pairId ?? wilayaIdOf(rec);
    if (id == null || id < WILAYA_MIN || id > WILAYA_MAX) {
      result.skippedNoId += 1;
      continue;
    }
    result.seen += 1;

    const per = rec.per_commune;
    const communesList: unknown[] = Array.isArray(per)
      ? per
      : Object.values(((per && typeof per === 'object') ? per : {}) as Record<string, unknown>);

    const homeValues: number[] = [];
    const deskValues: number[] = [];
    for (const c of communesList) {
      if (!c || typeof c !== 'object') continue;
      const cr = c as Record<string, unknown>;
      collectPositive(homeValues, cr.express_home);
      collectPositive(deskValues, cr.express_desk);
    }
    collectPositive(homeValues, rec.express_home, rec.home_fee);
    collectPositive(deskValues, rec.express_desk, rec.desk_fee);

    const home = modeOrMin(homeValues);
    const desk = modeOrMin(deskValues);
    if (home == null && desk == null) result.noPrice += 1;
    result.fees.set(id, { home, desk });

    const list: FeesCommuneEntry[] = [];
    for (const c of communesList) {
      if (!c || typeof c !== 'object') continue;
      const cr = c as Record<string, unknown>;
      const rawName = cr.commune_name ?? cr.name;
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      const rawId = cr.commune_id ?? cr.id;
      const communeId = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
      if (communeId == null || String(communeId).trim() === '' || !name) continue;
      list.push({
        id: communeId,
        name,
        home_fee: Number(cr.express_home) || null,
        desk_fee: Number(cr.express_desk) || null,
      });
    }
    if (list.length > 0) result.communes.set(id, list);
  }

  return result;
}

/**
 * Merge a page's entries into the stored list, keyed by `idField`: existing
 * entries whose id appears on this page are replaced, others are kept — so a
 * wilaya whose entries straddle two pages accumulates instead of being cut.
 */
function mergePageEntries(existing: unknown[], incoming: Record<string, unknown>[], idField: string): unknown[] {
  const incomingIds = new Set(incoming.map((e) => String(e[idField] ?? '')));
  const kept = existing.filter(
    (e) => !(e && typeof e === 'object' && incomingIds.has(String((e as Record<string, unknown>)[idField] ?? ''))),
  );
  return [...kept, ...incoming];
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

  const headers = {
    'X-API-ID': apiId,
    'X-API-TOKEN': apiToken,
    Accept: 'application/json',
    'User-Agent': 'AlineAbayaCouture/1.0',
  };
  const params = new URL(request.url).searchParams;
  const step = params.get('step');
  const rawPage = Number(params.get('page') ?? 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const selectRates = async () => {
    const { data, error } = await supabase
      .from('shipping_rates')
      .select('wilaya_code, wilaya_id, home_price_dzd, desk_price_dzd, home_fee_dzd, stopdesk_fee_dzd, communes, stopdesks')
      .order('wilaya_code');
    if (error) throw new SyncDbError(error.message);
    return data ?? [];
  };

  const upsertRows = async (rows: Record<string, unknown>[]) => {
    if (rows.length === 0) return;
    const { error } = await supabase.from('shipping_rates').upsert(rows, { onConflict: 'wilaya_code' });
    if (error) throw new SyncDbError(error.message);
  };

  const stampLastSynced = async () => {
    const { error } = await supabase
      .from('courier_settings')
      .update({ last_synced_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) throw new SyncDbError(error.message);
  };

  /**
   * Step `fees` — EXACTLY ONE Yalidine call: GET /v1/fees/?from_wilaya_id=N.
   * Parses wilaya tariffs AND extracts per_commune entries in the same pass
   * (fees + communes saved together). Only when per_commune is completely
   * absent does the browser fall back to ?step=communes (1 page per request).
   */
  const runFeesStep = async () => {
    const url = `${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}`;
    const res = await yalidineFetch(url, headers);
    let payload: unknown = null;
    if (res.ok) {
      payload = await res.json().catch(() => null);
    } else if (![400, 404, 422].includes(res.status)) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Yalidine fees request failed (HTTP ${res.status}).${detail ? ` ${detail.slice(0, 160)}` : ''}`);
    }

    const parsed = parseFeesPayload(payload);
    const rates = await selectRates();

    // Split rows: wilayas with a parsed contract price get ALL FOUR fee columns
    // written together; wilayas without one skip the fee columns entirely (their
    // existing Supabase values are kept — no hardcoded 800/500 fallback).
    const feeRows: Record<string, unknown>[] = [];
    const communesOnlyRows: Record<string, unknown>[] = [];
    for (const r of rates) {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      const fee = parsed.fees.get(wid);
      const communeList = parsed.communes.get(wid);
      const communesValue: unknown[] = communeList && communeList.length > 0 ? communeList : ((r.communes as unknown[]) ?? []);

      if (fee && (fee.home != null || fee.desk != null)) {
        feeRows.push({
          wilaya_code: r.wilaya_code,
          home_price_dzd: fee.home ?? (r.home_price_dzd != null ? Number(r.home_price_dzd) : null),
          desk_price_dzd: fee.desk ?? (r.desk_price_dzd != null ? Number(r.desk_price_dzd) : null),
          home_fee_dzd: fee.home ?? (r.home_fee_dzd != null ? Number(r.home_fee_dzd) : null),
          stopdesk_fee_dzd: fee.desk ?? (r.stopdesk_fee_dzd != null ? Number(r.stopdesk_fee_dzd) : null),
          communes: communesValue,
        });
      } else if (communeList && communeList.length > 0) {
        // No parsed price → fee columns untouched; only refresh the commune list.
        communesOnlyRows.push({ wilaya_code: r.wilaya_code, communes: communesValue });
      }
    }

    if (feeRows.length > 0) await upsertRows(feeRows);
    if (communesOnlyRows.length > 0) await upsertRows(communesOnlyRows);

    const communesExtracted = Array.from(parsed.communes.values()).reduce((sum, list) => sum + list.length, 0);
    const response: Record<string, unknown> = {
      step: 'fees',
      wilayas_synced: rates.length,
      fees_synced: parsed.fees.size,
      updated_count: feeRows.length,
      communes_extracted: communesExtracted,
      communes_synced: communesExtracted,
    };
    if (feeRows.length === 0) {
      // Nothing was priced → hand the debugger the exact reason + a raw sample.
      const warnings: string[] = [];
      if (parsed.shape === 'empty') {
        warnings.push('Réponse /v1/fees/ vide ou non reconnue — aucun tarif à extraire, tarifs existants conservés.');
      } else {
        warnings.push(`Aucun tarif positif parsé depuis /v1/fees/ (shape: ${parsed.shape}) — colonnes de tarifs existantes conservées.`);
      }
      if (parsed.seen > 0 && parsed.noPrice > 0) warnings.push(`${parsed.noPrice}/${parsed.seen} wilaya(s) sans valeur > 0 dans express_home/express_desk.`);
      if (parsed.skippedNoId > 0) warnings.push(`${parsed.skippedNoId} entrée(s) sans wilaya_id / to_wilaya_id valide.`);
      response.warnings = warnings;
      response.raw_sample = parsed.rawSample;
    }
    return response;
  };

  /**
   * Step `communes` — ONE page per request (`?page=N`), 1 call only; the
   * browser paces successive pages. Fallback used solely when the fees
   * response contained no per_commune data.
   */
  const runCommunesStep = async () => {
    const res = await yalidineFetch(`${YALIDINE_BASE}/communes/?page_size=1000&page=${page}`, headers);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Yalidine communes request failed (HTTP ${res.status}).${detail ? ` ${detail.slice(0, 160)}` : ''}`);
    }
    const payload: unknown = await res.json().catch(() => null);

    const communesByWilaya = new Map<number, CommuneEntry[]>();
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

    const rates = await selectRates();
    const stored = new Map<string, unknown[]>();
    const rows: Record<string, unknown>[] = [];
    for (const r of rates) {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      const pageList = communesByWilaya.get(wid);
      if (!pageList || pageList.length === 0) continue;
      const merged = mergePageEntries((r.communes as unknown[]) ?? [], pageList, 'id');
      stored.set(String(r.wilaya_code), merged);
      rows.push({ wilaya_code: r.wilaya_code, communes: merged });
    }
    await upsertRows(rows);

    const communesSynced = rates.reduce(
      (sum, r) => sum + (stored.get(String(r.wilaya_code)) ?? ((r.communes as unknown[]) ?? []) as unknown[]).length,
      0,
    );
    return { step: 'communes', page, next_page: nextPageNumber(payload, page), communes_synced: communesSynced };
  };

  /**
   * Step `centers` — ONE page per request (`?step=centers&page=N`, page_size=500),
   * 1 call only; returns `{ ok: true, next_page }` when has_more so the browser
   * paces pages with a 1500 ms delay. Stamps last_synced_at.
   */
  const runCentersStep = async () => {
    const res = await yalidineFetch(`${YALIDINE_BASE}/centers/?page_size=500&page=${page}`, headers);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Yalidine centers request failed (HTTP ${res.status}).${detail ? ` ${detail.slice(0, 160)}` : ''}`);
    }
    const payload: unknown = await res.json().catch(() => null);

    const centersByWilaya = new Map<number, CenterEntry[]>();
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

    const rates = await selectRates();
    const stored = new Map<string, unknown[]>();
    const rows: Record<string, unknown>[] = [];
    for (const r of rates) {
      const wid = Number(r.wilaya_id ?? r.wilaya_code);
      const pageList = centersByWilaya.get(wid);
      if (!pageList || pageList.length === 0) continue;
      const merged = mergePageEntries((r.stopdesks as unknown[]) ?? [], pageList, 'center_id');
      stored.set(String(r.wilaya_code), merged);
      rows.push({ wilaya_code: r.wilaya_code, stopdesks: merged });
    }
    await upsertRows(rows);
    await stampLastSynced();

    const centersSynced = rates.reduce(
      (sum, r) => sum + (stored.get(String(r.wilaya_code)) ?? ((r.stopdesks as unknown[]) ?? []) as unknown[]).length,
      0,
    );
    return { step: 'centers', page, next_page: nextPageNumber(payload, page), centers_synced: centersSynced };
  };

  try {
    if (step === 'fees') return NextResponse.json({ ok: true, ...(await runFeesStep()) });
    if (step === 'communes') return NextResponse.json({ ok: true, ...(await runCommunesStep()) });
    if (step === 'centers') return NextResponse.json({ ok: true, ...(await runCentersStep()) });
    if (step) {
      return NextResponse.json({ ok: false, error: `Unknown step "${step}". Use ?step=fees, ?step=communes or ?step=centers.` }, { status: 400 });
    }
    // No step → fees (1 call) + communes page 1 only if per_commune was absent + centers page 1 (compat).
    const fees = await runFeesStep();
    let communesSynced = fees.communes_extracted;
    if (communesSynced === 0) {
      const communes = await runCommunesStep();
      communesSynced = communes.communes_synced;
    }
    const centers = await runCentersStep();
    return NextResponse.json({
      ok: true,
      wilayas_synced: fees.wilayas_synced,
      communes_synced: communesSynced,
      centers_synced: centers.centers_synced,
    });
  } catch (error) {
    if (error instanceof YalidineRateLimitedError) {
      // Structured rate-limit response: exact endpoint path + minute/hour quota values.
      return NextResponse.json(
        {
          ok: false,
          rate_limited: true,
          retry_in_seconds: RATE_LIMITED_RETRY_SECONDS,
          quotas: error.quotas,
          error: error.message,
        },
        { status: 429 },
      );
    }
    if (error instanceof SyncDbError) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'Yalidine request failed.' }, { status: 502 });
  }
}
