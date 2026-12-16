import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getYalidineEnv } from '@/lib/yalidine-env';

export const runtime = 'nodejs';

const YALIDINE_PARCELS = 'https://api.yalidine.app/v1/parcels/';

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: 'Supabase server authentication is not configured.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const { apiId, apiToken } = await getYalidineEnv();
  if (!apiId || !apiToken) {
    return NextResponse.json({ error: 'Yalidine is not configured: YALIDINE_API_ID / YALIDINE_API_TOKEN are missing.' }, { status: 503 });
  }

  let payload: { order_id?: string };
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'A JSON request body with order_id is required.' }, { status: 400 });
  }
  if (!payload.order_id || typeof payload.order_id !== 'string') {
    return NextResponse.json({ error: 'order_id is required.' }, { status: 400 });
  }

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('*')
    .eq('id', payload.order_id)
    .maybeSingle();
  if (orderError) return NextResponse.json({ error: orderError.message }, { status: 500 });
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  const status = String(order.status ?? '').toLowerCase();
  if (status !== 'confirmed') {
    return NextResponse.json({ error: 'Only confirmed orders can be dispatched.' }, { status: 409 });
  }
  if (order.tracking_code) {
    return NextResponse.json({ error: 'This order has already been dispatched.' }, { status: 409 });
  }

  /* orders.delivery_type stores 'home' | 'desk' (legacy 'stopdesk' also tolerated) */
  const isStopdesk = String(order.delivery_type ?? 'home') !== 'home';
  const items: Array<Record<string, unknown>> = Array.isArray(order.items) ? order.items : [];
  const productList = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const title = String(item.title_fr ?? item.title ?? item.title_ar ?? '').trim();
      const size = item.size ? ` (Taille ${String(item.size).trim()})` : '';
      return `${qty} × ${title}${size}`;
    })
    .filter((line) => !line.startsWith('0') && line.trim() !== '')
    .join(', ');

  const fullName = String(order.customer_name ?? '').trim();
  const spaceIndex = fullName.indexOf(' ');
  const firstname = spaceIndex > 0 ? fullName.slice(0, spaceIndex) : fullName;
  const familyname = spaceIndex > 0 ? fullName.slice(spaceIndex + 1) : fullName;

  const body = {
    order_id: order.order_number,
    firstname,
    familyname,
    contact_phone: String(order.customer_phone ?? order.phone ?? ''),
    address: isStopdesk ? String(order.stopdesk_name ?? '') : String(order.address ?? ''),
    to_commune_name: String(order.commune ?? ''),
    to_wilaya_name: String(order.wilaya_name ?? ''),
    product_list: productList,
    price: Number(order.total_dzd),
    do_insurance: false,
    declared_value: Number(order.subtotal_dzd),
    freeshipping: true,
    is_stopdesk: isStopdesk,
    stopdesk_id: isStopdesk ? Number(order.stopdesk_id) : null,
  };

  let upstream: Response;
  try {
    upstream = await fetch(YALIDINE_PARCELS, {
      method: 'POST',
      headers: { 'X-API-ID': apiId, 'X-API-TOKEN': apiToken, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
      cache: 'no-store',
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Yalidine request failed.' }, { status: 502 });
  }

  let data: unknown = null;
  try {
    const raw = await upstream.text();
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }

  if (!upstream.ok) {
    const record = (data ?? {}) as Record<string, unknown>;
    const message =
      typeof record.message === 'string' ? record.message :
      typeof record.error === 'string' ? record.error :
      `Yalidine rejected the parcel (HTTP ${upstream.status}).`;
    return NextResponse.json({ error: message, detail: data }, { status: 502 });
  }

  /* Response shapes seen from Yalidine: { tracking, label } or { "<order_id>": { tracking, label, … } } */
  let tracking = '';
  let label = '';
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (typeof record.tracking === 'string') {
      tracking = record.tracking;
      label = typeof record.label === 'string' ? record.label : '';
    } else {
      const candidates: unknown[] = Array.isArray(data) ? data : Object.values(record);
      const hit = candidates.find((value): value is Record<string, unknown> =>
        !!value && typeof value === 'object' && typeof (value as Record<string, unknown>).tracking === 'string');
      if (hit) {
        tracking = String(hit.tracking ?? '');
        label = typeof hit.label === 'string' ? hit.label : '';
      }
    }
  }
  if (!tracking) {
    return NextResponse.json({ error: 'Yalidine response did not include a tracking code.', detail: data }, { status: 502 });
  }

  const { error: updateError } = await supabase.from('orders').update({
    tracking_code: tracking,
    bordereau_url: label || null,
    courier_provider: 'yalidine',
    courier_status: 'dispatched',
  }).eq('id', order.id);
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });

  return NextResponse.json({ ok: true, tracking, label });
}
