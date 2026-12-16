import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_BASE = 'https://api.yalidine.app/v1';
const WILAYA_MIN = 1;
const WILAYA_MAX = 58;

// Rate-limit safety: quota-aware pacing — one request at a time, never parallel.
type Pace = { minIntervalMs: number; lowSecondQuotaMs: number };
/** Default pacing for the single-call steps (centers/communes): ≥450 ms apart. */
const DEFAULT_PACE: Pace = { minIntervalMs: 450, lowSecondQuotaMs: 1200 };
/** Chunked fees pacing: 250 ms between wilayas, 1100 ms when second-quota-left ≤ 1. */
const FEES_CHUNK_PACE: Pace = { minIntervalMs: 250, lowSecondQuotaMs: 1100 };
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

type YalidineCall =
  | { rateLimited: false; res: Response; quotas: Quotas }
  | { rateLimited: true; url: string; status: number; quotas: Quotas };

/**
 * Quota-aware, rate-limit-safe request against api.yalidine.app.
 * - Callers must await one call at a time — never fire them in parallel.
 * - Enforces `pace.minIntervalMs` between consecutive requests.
 * - After EVERY response the quota headers are read: if `second-quota-left`
 *   is ≤ 1 the helper sleeps `pace.lowSecondQuotaMs` before the next call.
 * - HTTP 429 (or `minute-quota-left` = 0) → logs the exact endpoint URL +
 *   quota headers and reports `rateLimited: true` (no throw) so chunked
 *   callers can keep their saved progress and resume at the failed wilaya.
 */
async function yalidineCall(url: string, headers: Record<string, string>, pace: Pace = DEFAULT_PACE): Promise<YalidineCall> {
  const gap = lastYalidineRequestAt + pace.minIntervalMs - Date.now();
  if (gap > 0) await sleep(gap);
  lastYalidineRequestAt = Date.now();

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000), cache: 'no-store' });
  const quotas = readQuotas(res);

  if (res.status === 429 || quotas.minute_quota_left === 0) {
    // Exact endpoint + quota headers, so we can see which endpoint hit the limit.
    console.error(`[yalidine] rate limit on ${url} (HTTP ${res.status}) — quotas: ${JSON.stringify(quotas)}`);
    return { rateLimited: true, url, status: res.status, quotas };
  }

  // Nearly exhausted per-second quota → pause before any subsequent call.
  if (quotas.second_quota_left != null && quotas.second_quota_left <= 1) await sleep(pace.lowSecondQuotaMs);

  return { rateLimited: false, res, quotas };
}

/**
 * Throwing wrapper for the single-call steps (centers/communes): a rate limit
 * becomes YalidineRateLimitedError → `{ ok: false, rate_limited: true,
 * retry_in_seconds: 60, quotas, error }` with the exact endpoint diagnostic.
 */
async function yalidineFetch(url: string, headers: Record<string, string>): Promise<Response> {
  const call = await yalidineCall(url, headers);
  if (call.rateLimited) throw new YalidineRateLimitedError(call.url, call.quotas);
  return call.res;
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
function parseFeesPayload(payload: unknown, fallbackId?: number): FeesParseResult {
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
      return parseFeesPayload(root.data, fallbackId);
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
    const id = pairId ?? wilayaIdOf(rec) ?? (fallbackId != null && pairs.length === 1 ? fallbackId : null);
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

  // Chunked fees range for ?step=fees: start/end from query params, else JSON
  // body, else the full 1..58 range.
  let bodyRange: unknown = null;
  if (step === 'fees') bodyRange = await request.json().catch(() => null);
  const rangeValue = (key: 'start' | 'end', fallback: number): number => {
    const fromQuery = params.has(key) ? Number(params.get(key)) : NaN;
    const fromBody = bodyRange && typeof bodyRange === 'object' ? Number((bodyRange as Record<string, unknown>)[key]) : NaN;
    const chosen = Number.isFinite(fromQuery) ? fromQuery : Number.isFinite(fromBody) ? fromBody : fallback;
    return Math.min(WILAYA_MAX, Math.max(WILAYA_MIN, Math.floor(chosen)));
  };
  const rangeStart = rangeValue('start', WILAYA_MIN);
  const rangeEnd = rangeValue('end', WILAYA_MAX);
  const [feesStart, feesEnd] = rangeStart <= rangeEnd ? [rangeStart, rangeEnd] : [rangeEnd, rangeStart];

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
   * Step `fees` — chunked wilaya range: sequentially calls
   * GET /v1/fees/?from_wilaya_id=N&to_wilaya_id=T for T = start..end with
   * rate-limit-safe pacing (250 ms; 1100 ms when second-quota-left ≤ 1).
   * Each wilaya is upserted the moment it is parsed, so on HTTP 429 /
   * minute-quota-left = 0 the step returns immediately with
   * `{ ok: false, rate_limited: true, failed_wilaya, updated_count }` and the
   * UI resumes at `failed_wilaya` after 60 s. Only positive parsed fees are
   * written — never hardcoded 800/500 defaults.
   */
  const runFeesStep = async (start: number, end: number): Promise<{ status: number; body: Record<string, unknown> }> => {
    const rates = await selectRates();
    const rowByCode = new Map<number, (typeof rates)[number]>();
    for (const r of rates) rowByCode.set(Number(r.wilaya_code), r);

    let updatedCount = 0;
    let sampleAlger: Record<string, unknown> | null = null;
    let firstRawSample: string[] = [];
    let seen = 0;
    let noPrice = 0;
    let skippedNoId = 0;
    const shapes = new Set<string>();

    for (let toWilayaId = start; toWilayaId <= end; toWilayaId += 1) {
      const url = `${YALIDINE_BASE}/fees/?from_wilaya_id=${senderWilayaId}&to_wilaya_id=${toWilayaId}`;
      const call = await yalidineCall(url, headers, FEES_CHUNK_PACE);
      if (call.rateLimited) {
        return {
          status: 429,
          body: {
            ok: false,
            rate_limited: true,
            failed_wilaya: toWilayaId,
            updated_count: updatedCount,
            retry_in_seconds: RATE_LIMITED_RETRY_SECONDS,
            quotas: call.quotas,
            error: rateLimitMessage(url, call.quotas),
          },
        };
      }

      const res = call.res;
      let payload: unknown = null;
      if (res.ok) {
        payload = await res.json().catch(() => null);
      } else if (![400, 404, 422].includes(res.status)) {
        const detail = await res.text().catch(() => '');
        throw new Error(`Yalidine fees request failed (HTTP ${res.status}).${detail ? ` ${detail.slice(0, 160)}` : ''}`);
      }

      const parsed = parseFeesPayload(payload, toWilayaId);
      seen += parsed.seen;
      noPrice += parsed.noPrice;
      skippedNoId += parsed.skippedNoId;
      if (firstRawSample.length === 0) firstRawSample = parsed.rawSample;
      if (parsed.shape !== 'empty') shapes.add(parsed.shape);

      const fee = parsed.fees.get(toWilayaId);
      const communeList = parsed.communes.get(toWilayaId);
      const row = rowByCode.get(toWilayaId);
      // Never a hardcoded fallback: only a wilaya with a valid positive numeric
      // fee is updated (an unparsed half keeps its existing DB value).
      if (!row || !fee || (fee.home == null && fee.desk == null)) continue;

      const communesValue: unknown[] = communeList && communeList.length > 0 ? communeList : ((row.communes as unknown[]) ?? []);
      await upsertRows([{
        wilaya_code: row.wilaya_code,
        home_price_dzd: fee.home ?? (row.home_price_dzd != null ? Number(row.home_price_dzd) : null),
        desk_price_dzd: fee.desk ?? (row.desk_price_dzd != null ? Number(row.desk_price_dzd) : null),
        home_fee_dzd: fee.home ?? (row.home_fee_dzd != null ? Number(row.home_fee_dzd) : null),
        stopdesk_fee_dzd: fee.desk ?? (row.stopdesk_fee_dzd != null ? Number(row.stopdesk_fee_dzd) : null),
        communes: communesValue,
      }]);
      updatedCount += 1;
      if (toWilayaId === 16) {
        // sample_alger — parsed contract prices for wilaya 16 (Alger).
        sampleAlger = {
          wilaya_code: row.wilaya_code,
          home_price_dzd: fee.home,
          desk_price_dzd: fee.desk,
          home_fee_dzd: fee.home,
          stopdesk_fee_dzd: fee.desk,
          communes: communesValue.length,
        };
      }
    }

    const body: Record<string, unknown> = { ok: true, step: 'fees', updated_count: updatedCount, sample_alger: sampleAlger };
    if (updatedCount === 0) {
      const warnings: string[] = [];
      if (shapes.size === 0) {
        warnings.push('Réponses /v1/fees/ vides ou non reconnues — aucun tarif à extraire, tarifs existants conservés.');
      } else {
        warnings.push(`Aucun tarif positif parsé sur ${start}–${end} (shapes: ${Array.from(shapes).join(', ')}) — colonnes de tarifs existantes conservées.`);
      }
      if (seen > 0 && noPrice > 0) warnings.push(`${noPrice}/${seen} wilaya(s) sans valeur > 0 dans express_home/express_desk.`);
      if (skippedNoId > 0) warnings.push(`${skippedNoId} entrée(s) sans wilaya_id / to_wilaya_id valide.`);
      body.warnings = warnings;
      body.raw_sample = firstRawSample;
    }
    return { status: 200, body };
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
    if (step === 'fees') {
      const result = await runFeesStep(feesStart, feesEnd);
      return NextResponse.json(result.body, { status: result.status });
    }
    if (step === 'communes') return NextResponse.json({ ok: true, ...(await runCommunesStep()) });
    if (step === 'centers') return NextResponse.json({ ok: true, ...(await runCentersStep()) });
    if (step) {
      return NextResponse.json({ ok: false, error: `Unknown step "${step}". Use ?step=fees, ?step=communes or ?step=centers.` }, { status: 400 });
    }
    // No step → full-range chunked fees + centers page 1 (compat).
    const fees = await runFeesStep(WILAYA_MIN, WILAYA_MAX);
    if (fees.status !== 200) return NextResponse.json(fees.body, { status: fees.status });
    const centers = await runCentersStep();
    return NextResponse.json({
      ok: true,
      updated_count: fees.body.updated_count,
      sample_alger: fees.body.sample_alger,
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
