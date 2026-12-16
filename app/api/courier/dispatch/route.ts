import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: 'Supabase server authentication is not configured.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const token = process.env.COURIER_API_TOKEN;
  const endpoint = process.env.COURIER_API_URL;
  if (!token) return NextResponse.json({ error: 'Courier is not configured: COURIER_API_TOKEN is missing.' }, { status: 503 });
  if (!endpoint) return NextResponse.json({ error: 'Courier is not configured: set COURIER_API_URL to the Yalidine or Maystro order endpoint.' }, { status: 503 });

  let payload: { provider?: string; order?: unknown };
  try { payload = await request.json(); }
  catch { return NextResponse.json({ error: 'A JSON request body is required.' }, { status: 400 }); }
  const provider = payload.provider?.toLowerCase();
  if (!['yalidine', 'maystro'].includes(provider ?? '')) return NextResponse.json({ error: 'provider must be yalidine or maystro.' }, { status: 400 });
  if (!payload.order || typeof payload.order !== 'object') return NextResponse.json({ error: 'order must be an object.' }, { status: 400 });

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, 'X-API-Key': token, 'X-Courier-Provider': provider! },
      body: JSON.stringify(payload.order),
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    });
    const raw = await upstream.text();
    let data: unknown = raw;
    try { data = raw ? JSON.parse(raw) : null; } catch { /* upstream returned plain text */ }
    return NextResponse.json({ provider, ok: upstream.ok, status: upstream.status, result: data }, { status: upstream.ok ? 200 : 502 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Courier request failed.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
