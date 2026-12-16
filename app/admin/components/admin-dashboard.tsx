'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { WILAYAS } from '@/lib/admin/wilayas';
import { ImageUpload } from './image-upload';
import { ArrowDownToLine, ArrowUpRight, BarChart3, Boxes, Check, ChevronDown, CircleDollarSign, ClipboardList, Image as ImageIcon, LogOut, MapPinned, Package, Pencil, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Tag, Trash2, Truck, X } from 'lucide-react';

type Status = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
type DbOrder = { id: string; order_number: number; customer_name: string; phone?: string; customer_phone?: string; wilaya_code: number; wilaya_id?: number | null; wilaya_name?: string; commune: string; address?: string | null; delivery_type: 'home'|'desk'|'stopdesk'; stopdesk_id?: string | null; stopdesk_name?: string | null; items: any; subtotal_dzd: number; shipping_dzd: number; shipping_fee_dzd?: number | null; total_dzd: number; status: string; tracking_code?: string | null; tracking_number?: string | null; bordereau_url?: string | null; courier_status?: string | null; created_at: string };
type DbProduct = { id: string; title_fr: string; title_ar: string; description_fr: string; description_ar: string; price_dzd: number; original_price_dzd?: number | null; old_price_dzd?: number | null; category_id: string; sizes: string[]; colors?: any[]; color_variants?: any[]; in_stock: boolean; created_at: string };
type DbBanner = { id: string; image_url: string; title_fr: string; title_ar: string; subtitle_fr?: string; subtitle_ar?: string; link_url?: string; link_slug?: string; is_active: boolean };
type Category = { id: string; name_fr: string; name_ar: string; slug: string; sort_order?: number; is_active: boolean };
type DbRate = { wilaya_code: number; wilaya_id?: number | null; wilaya_name_fr: string; wilaya_name_ar: string; home_price_dzd: number; desk_price_dzd: number; home_fee_dzd?: number; stopdesk_fee_dzd?: number; stopdesks?: { center_id?: string; name_fr?: string; name_ar?: string; commune_name?: string; address?: string }[]; communes?: { name?: string; has_stop_desk?: boolean; is_deliverable?: boolean }[]; is_active: boolean };
type Tab = 'orders'|'categories'|'catalog'|'banners'|'shipping';
type Range = 'today'|'yesterday'|'7days'|'month'|'custom';
type ColorForm = { name_fr: string; name_ar: string; hex: string; images: string };
const statuses: Status[] = ['pending','confirmed','shipped','delivered','cancelled'];
/* Stored status casing may vary ('Pending' vs 'pending') — normalise everywhere */
const statusOf = (order: DbOrder): Status => (String(order.status ?? 'pending').toLowerCase() as Status);
const money = (value: number) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(value) || 0)} DA`;
const dateLabel = (value: string) => new Intl.DateTimeFormat('fr-FR', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }).format(new Date(value));
const rangeLabel: Record<Range,string> = { today:'Aujourd’hui', yesterday:'Hier', '7days':'7 derniers jours', month:'Ce mois', custom:'Période personnalisée' };
function localDayStart(date = new Date()) { const d = new Date(date); d.setHours(0,0,0,0); return d; }
function dateBounds(range: Range, from: string, to: string) {
  const now = new Date(); const today = localDayStart(now); let start = new Date(today); let end = new Date(today); end.setDate(end.getDate()+1);
  if (range === 'yesterday') { start.setDate(start.getDate()-1); end = new Date(today); }
  if (range === '7days') start.setDate(start.getDate()-6);
  if (range === 'month') start = new Date(now.getFullYear(), now.getMonth(), 1);
  if (range === 'custom' && from) start = new Date(`${from}T00:00:00`);
  if (range === 'custom' && to) { end = new Date(`${to}T00:00:00`); end.setDate(end.getDate()+1); }
  const duration = Math.max(86400000, end.getTime()-start.getTime());
  return { start, end, prevStart: new Date(start.getTime()-duration), prevEnd: start };
}
function growth(current: number, previous: number) { if (!previous) return current ? '+100%' : '0%'; const pct = Math.round(((current-previous)/Math.abs(previous))*100); return `${pct > 0 ? '+' : ''}${pct}%`; }
function csvCell(value: unknown) { return `"${String(value ?? '').replaceAll('"','""')}"`; }
/* Strict LTR isolation for plain numbers displayed in the dashboard */
function Num({ children }: { children: React.ReactNode }) {
  return <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{children}</span>;
}
function slugify(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/* ——— Demo boutique seed: 4 UAE categories, 6 abayas, 8 reviews ——— */
const DEMO_CATEGORIES = [
  { slug: 'abayas-broderie-doree', name_fr: 'Abayas Broderie Dorée', name_ar: 'عبايات بتطريز ذهبي', sort_order: 10, is_active: true },
  { slug: 'abayas-soie-nidha', name_fr: 'Abayas Soie & Nidha', name_ar: 'عبايات حرير ونشيدة', sort_order: 20, is_active: true },
  { slug: 'ensembles-kimono-abaya', name_fr: 'Ensembles Kimono & Abaya', name_ar: 'أطقم كيمونو وعباية', sort_order: 30, is_active: true },
  { slug: 'abayas-ramadan-soiree', name_fr: 'Abayas Ramadan & Soirée', name_ar: 'عبايات رمضان والسهرة', sort_order: 40, is_active: true },
];
type DemoColor = { name_fr: string; name_ar: string; hex: string; img: string };
type DemoProduct = { catSlug: string; title_fr: string; title_ar: string; description_fr: string; description_ar: string; price_dzd: number; old_price_dzd: number; sort_order: number; colors: DemoColor[] };
const DEMO_PRODUCTS: DemoProduct[] = [
  {
    catSlug: 'abayas-broderie-doree', sort_order: 10,
    title_fr: 'Abaya Broderie Dorée Noor', title_ar: 'عباية تطريز ذهبي نور',
    description_fr: 'Abaya royale en soie nidha avec broderie or le long des manches et du col, doublure fluide et coupe droite. Confectionnée aux Émirats 🇦🇪.',
    description_ar: 'عباية ملكية من نسيج النشيدة مع تطريز ذهبي على الأكمام والياقة، بطانة انسيابية وقصّة مستقيمة. صُنعت في الإمارات 🇦🇪.',
    price_dzd: 12500, old_price_dzd: 14700,
    colors: [
      { name_fr: 'Noir', name_ar: 'أسود', hex: '#0B0B0B', img: '/demo/abaya-royale-noir.webp' },
      { name_fr: 'Émeraude', name_ar: 'زمردي', hex: '#0F6B4F', img: '/demo/abaya-royale-emeraude.webp' },
      { name_fr: 'Rubis', name_ar: 'ياقوتي', hex: '#9B1B30', img: '/demo/abaya-kimono-rubis.webp' },
      { name_fr: 'Argent', name_ar: 'فضي', hex: '#C7CBD1', img: '/demo/abaya-soiree-argent.webp' },
    ],
  },
  {
    catSlug: 'abayas-broderie-doree', sort_order: 20,
    title_fr: 'Abaya Broderie Wafa', title_ar: 'عباية تطريز وفاء',
    description_fr: 'Abaya droite en crêpe nidha, broderie or discrète sur le devant et passepoil doré. Doublure respirante, idéale au quotidien. Fabriquée aux Émirats 🇦🇪.',
    description_ar: 'عباية مستقيمة من كريب النشيدة مع تطريز ذهبي خفيف في الأمام وحاشية ذهبية. بطانة متنفّسة، مثالية للاستخدام اليومي. صُنعت في الإمارات 🇦🇪.',
    price_dzd: 15500, old_price_dzd: 19900,
    colors: [
      { name_fr: 'Marron', name_ar: 'بني', hex: '#6B4A2E', img: '/demo/abaya-papillon-marron.webp' },
      { name_fr: 'Turquoise', name_ar: 'فيروزي', hex: '#2FB6B6', img: '/demo/abaya-kimono-turquoise.webp' },
      { name_fr: 'Noir', name_ar: 'أسود', hex: '#0B0B0B', img: '/demo/abaya-royale-noir.webp' },
      { name_fr: 'Rubis', name_ar: 'ياقوتي', hex: '#9B1B30', img: '/demo/abaya-kimono-rubis.webp' },
    ],
  },
  {
    catSlug: 'abayas-soie-nidha', sort_order: 10,
    title_fr: 'Abaya Soie & Nidha Layla', title_ar: 'عباية حرير ونشيدة ليلى',
    description_fr: 'Abaya fluide en soie nidha avec ceinture dorée amovible, manches légèrement évasées et tombé impeccable. Une pièce signature des ateliers d’Abou Dabi 🇦🇪.',
    description_ar: 'عباية انسيابية من حرير النشيدة مع حزام ذهبي قابل للفك، أكمام واسعة قليلاً ونسجم مثالي. قطعة مميزة من ورش أبوظبي 🇦🇪.',
    price_dzd: 14800, old_price_dzd: 18000,
    colors: [
      { name_fr: 'Marron', name_ar: 'بني', hex: '#6B4A2E', img: '/demo/abaya-papillon-marron.webp' },
      { name_fr: 'Rose', name_ar: 'وردي', hex: '#E39AA8', img: '/demo/abaya-papillon-rose.webp' },
      { name_fr: 'Turquoise', name_ar: 'فيروزي', hex: '#2FB6B6', img: '/demo/abaya-kimono-turquoise.webp' },
      { name_fr: 'Noir', name_ar: 'أسود', hex: '#0B0B0B', img: '/demo/abaya-royale-noir.webp' },
    ],
  },
  {
    catSlug: 'ensembles-kimono-abaya', sort_order: 10,
    title_fr: 'Ensemble Kimono & Abaya Amira', title_ar: 'طقم كيمونو وعباية أميرة',
    description_fr: 'Ensemble deux pièces : kimono long à manches larges et abaya assortie, ceinture nouée dorée. Tissu léger premium, finitions émiraties soignées 🇦🇪.',
    description_ar: 'طقم قطعتين: كيمونو طويل بأكمام واسعة وعباية متناسقة مع حزام ذهبي مربوط. قماش فاخر خفيف وتشطيبات إماراتية أنيقة 🇦🇪.',
    price_dzd: 16900, old_price_dzd: 21100,
    colors: [
      { name_fr: 'Émeraude', name_ar: 'زمردي', hex: '#0F6B4F', img: '/demo/abaya-royale-emeraude.webp' },
      { name_fr: 'Turquoise', name_ar: 'فيروزي', hex: '#2FB6B6', img: '/demo/abaya-kimono-turquoise.webp' },
      { name_fr: 'Rose', name_ar: 'وردي', hex: '#E39AA8', img: '/demo/abaya-papillon-rose.webp' },
    ],
  },
  {
    catSlug: 'abayas-ramadan-soiree', sort_order: 10,
    title_fr: 'Abaya Ramadan Sabr', title_ar: 'عباية رمضان صبر',
    description_fr: 'Abaya légère en tissu nidha respirant, parfaite pour les soirées de Ramadan et les Iftar. Coupe fluide, broderie fine et lavage facile 🇦🇪.',
    description_ar: 'عباية خفيفة من قماش النشيدة المتنفّس، مثالية لأمسيات رمضان والعشاء. قصّة انسيابية وتطريز رفيع وسهلة الغسل 🇦🇪.',
    price_dzd: 11900, old_price_dzd: 14900,
    colors: [
      { name_fr: 'Noir', name_ar: 'أسود', hex: '#0B0B0B', img: '/demo/abaya-royale-noir.webp' },
      { name_fr: 'Argent', name_ar: 'فضي', hex: '#C7CBD1', img: '/demo/abaya-soiree-argent.webp' },
      { name_fr: 'Rubis', name_ar: 'ياقوتي', hex: '#9B1B30', img: '/demo/abaya-kimono-rubis.webp' },
    ],
  },
  {
    catSlug: 'abayas-ramadan-soiree', sort_order: 20,
    title_fr: 'Abaya Soirée Dunar', title_ar: 'عباية سهرة دنار',
    description_fr: 'Abaya de soirée premium avec dégradé satiné, reflets dorés et coupe cintrée. La pièce des mariages et des grandes occasions, confectionnée aux Émirats 🇦🇪.',
    description_ar: 'عباية سهرة فاخرة بلمسة ساتان متوهجة وتفاصيل ذهبية وقصّة محتضنة. القطعة للحفلات والمناسبات الكبرى، صُنعت في الإمارات 🇦🇪.',
    price_dzd: 18900, old_price_dzd: 25200,
    colors: [
      { name_fr: 'Noir', name_ar: 'أسود', hex: '#0B0B0B', img: '/demo/abaya-soiree-noir.webp' },
      { name_fr: 'Argent', name_ar: 'فضي', hex: '#C7CBD1', img: '/demo/abaya-soiree-argent.webp' },
      { name_fr: 'Émeraude', name_ar: 'زمردي', hex: '#0F6B4F', img: '/demo/abaya-royale-emeraude.webp' },
      { name_fr: 'Rose', name_ar: 'وردي', hex: '#E39AA8', img: '/demo/abaya-papillon-rose.webp' },
    ],
  },
];
type DemoReview = { title_fr: string; name: string; wilaya: string; rating: number; comment: string };
const DEMO_REVIEWS: DemoReview[] = [
  { title_fr: 'Abaya Broderie Dorée Noor', name: 'Amina K.', wilaya: 'Alger', rating: 5, comment: 'Coupe impeccable et broderie magnifique. Livrée à Alger en 2 jours.' },
  { title_fr: 'Abaya Broderie Dorée Noor', name: 'Nadia M.', wilaya: 'Alger', rating: 4, comment: 'Très belle qualité, le 54 est parfait. Je recommande.' },
  { title_fr: 'Abaya Broderie Wafa', name: 'Yasmine B.', wilaya: 'Oran', rating: 5, comment: 'L’abaya est encore plus belle en vrai, livraison Oran rapide.' },
  { title_fr: 'Abaya Soie & Nidha Layla', name: 'Sara H.', wilaya: 'Sétif', rating: 5, comment: 'Soie douce et brillante, très élégante pour le travail.' },
  { title_fr: 'Abaya Soie & Nidha Layla', name: 'Lina T.', wilaya: 'Constantine', rating: 5, comment: 'المقاس ممتاز والتوصيل سريع، شكرًا لكم.' },
  { title_fr: 'Ensemble Kimono & Abaya Amira', name: 'Meriem A.', wilaya: 'Oran', rating: 5, comment: 'Kimono superbe, j’adore le vert émeraude.' },
  { title_fr: 'Abaya Ramadan Sabr', name: 'Rachida B.', wilaya: 'Constantine', rating: 5, comment: 'Légère et confortable, parfaite pour Ramadan. Mabrouk !' },
  { title_fr: 'Abaya Soirée Dunar', name: 'Amel Z.', wilaya: 'Sétif', rating: 5, comment: 'Parfaite pour les soirées, livraison rapide à Sétif.' },
];

export default function AdminDashboard() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('orders');
  const [range, setRange] = useState<Range>('7days');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [orders, setOrders] = useState<DbOrder[]>([]);
  const [products, setProducts] = useState<DbProduct[]>([]);
  const [banners, setBanners] = useState<DbBanner[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [rates, setRates] = useState<DbRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [productModal, setProductModal] = useState<DbProduct | 'new' | null>(null);
  const [bannerModal, setBannerModal] = useState<DbBanner | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingTariffs, setSavingTariffs] = useState(false);
  const [savingCourier, setSavingCourier] = useState(false);
  const [rateSearch, setRateSearch] = useState('');
  const [ratesDirty, setRatesDirty] = useState(false);
  const [courierDraft, setCourierDraft] = useState({ active_courier: 'manual', sender_wilaya_id: '16', threshold: '' });
  const [pixelDraft, setPixelDraft] = useState({ meta: '', tiktok: '', enabled: true });
  const [savingPixels, setSavingPixels] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncingYalidine, setSyncingYalidine] = useState(false);
  const [syncLabel, setSyncLabel] = useState<string | null>(null);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [rateDrafts, setRateDrafts] = useState<Record<number, { home: string; desk: string; active: boolean }>>({});
  const [supabase] = useState(() => createSupabaseBrowserClient());

  const loadData = useCallback(async () => {
    if (!supabase) { setError('Configuration Supabase manquante. Ajoutez NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_ANON_KEY.'); setLoading(false); return; }
    setLoading(true); setError('');
    const [orderRes, productRes, bannerRes, categoryRes, rateRes, settingsRes] = await Promise.all([
      supabase.from('orders').select('*').order('created_at', { ascending: false }),
      supabase.from('products').select('*').order('created_at', { ascending: false }),
      supabase.from('banners').select('*').order('is_active', { ascending: false }),
      supabase.from('categories').select('id,name_fr,name_ar,slug,sort_order,is_active').order('sort_order'),
      supabase.from('shipping_rates').select('*').order('wilaya_code'),
      supabase.from('courier_settings').select('*').eq('id', 1).maybeSingle(),
    ]);
    const failure = orderRes.error || productRes.error || bannerRes.error || categoryRes.error || rateRes.error || settingsRes.error;
    if (failure) setError(failure.message);
    setOrders((orderRes.data ?? []) as DbOrder[]); setProducts((productRes.data ?? []) as DbProduct[]);
    setBanners((bannerRes.data ?? []) as DbBanner[]); setCategories((categoryRes.data ?? []) as Category[]);
    const fetched = (rateRes.data ?? []) as DbRate[]; setRates(fetched);
    const drafts: Record<number,{home:string;desk:string;active:boolean}> = {};
    fetched.forEach((r) => drafts[r.wilaya_code] = { home: String(r.home_fee_dzd ?? r.home_price_dzd ?? 0), desk: String(r.stopdesk_fee_dzd ?? r.desk_price_dzd ?? 0), active: r.is_active });
    setRateDrafts(drafts);
    const cs = settingsRes.data as { active_courier?: string; sender_wilaya_id?: number; free_shipping_threshold_dzd?: number | null } | null;
    setCourierDraft({ active_courier: cs?.active_courier ?? 'manual', sender_wilaya_id: String(cs?.sender_wilaya_id ?? 16), threshold: cs?.free_shipping_threshold_dzd == null ? '' : String(cs.free_shipping_threshold_dzd) });
    setLastSyncedAt((settingsRes.data as { last_synced_at?: string | null } | null)?.last_synced_at ?? null);
    const px = settingsRes.data as { meta_pixel_id?: string | null; tiktok_pixel_id?: string | null; pixel_enabled?: boolean | null } | null;
    setPixelDraft({ meta: String(px?.meta_pixel_id ?? ''), tiktok: String(px?.tiktok_pixel_id ?? ''), enabled: px?.pixel_enabled !== false });
    setRatesDirty(false);
    setLoading(false);
  }, [supabase]);
  useEffect(() => { void loadData(); }, [loadData]);

  const bounds = useMemo(() => dateBounds(range, fromDate, toDate), [range, fromDate, toDate]);
  const inRange = (order: DbOrder, start = bounds.start, end = bounds.end) => { const d = new Date(order.created_at); return d >= start && d < end; };
  const rangeOrders = orders.filter((order) => inRange(order));
  const priorOrders = orders.filter((order) => inRange(order, bounds.prevStart, bounds.prevEnd));
  const confirmedValue = (items: DbOrder[]) => items.filter((o) => ['confirmed','shipped','delivered'].includes(statusOf(o))).reduce((sum,o) => sum + Number(o.total_dzd), 0);
  const total = rangeOrders.length;
  const revenue = confirmedValue(rangeOrders);
  const rate = total ? (rangeOrders.filter((o) => ['confirmed','shipped','delivered'].includes(statusOf(o))).length / total) * 100 : 0;
  const pending = rangeOrders.filter((o) => statusOf(o) === 'pending').length;
  const prevRate = priorOrders.length ? (priorOrders.filter((o) => ['confirmed','shipped','delivered'].includes(statusOf(o))).length / priorOrders.length) * 100 : 0;
  const filteredOrders = rangeOrders.filter((o) => (statusFilter === 'all' || statusOf(o) === statusFilter) && `${o.customer_name} ${o.customer_phone ?? o.phone ?? ''} ${o.order_number}`.toLowerCase().includes(search.toLowerCase()));
  const filteredWilayas = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();
    if (!q) return WILAYAS;
    return WILAYAS.filter((w) => String(w.code).padStart(2, '0').includes(q) || w.code === Number(q) || w.fr.toLowerCase().includes(q) || w.ar.includes(rateSearch.trim()));
  }, [rateSearch]);
  const totalDesks = rates.reduce((sum, r) => sum + (r.stopdesks?.length ?? 0), 0);
  const communesTotal = rates.reduce((sum, r) => sum + (r.communes?.length ?? 0), 0);

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(''), 3200); };
  const exportCsv = () => {
    const rows = rangeOrders.filter((o) => ['confirmed','shipped','delivered'].includes(statusOf(o)));
    const csv = ['Order,Date,Customer,Phone,Wilaya,Commune,Status,Subtotal,Shipping,Total,Items', ...rows.map((o) => [o.order_number,dateLabel(o.created_at),o.customer_name,o.customer_phone ?? o.phone ?? '',o.wilaya_code,o.commune,statusOf(o),o.subtotal_dzd,o.shipping_dzd,o.total_dzd,JSON.stringify(o.items)].map(csvCell).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff'+csv], { type:'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = `commandes-confirmees-${range}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const changeStatus = async (order: DbOrder, status: Status) => {
    if (!supabase) return;
    /* orders.status CHECK constraint stores canonical capitalisation ('Pending', 'Confirmed', …) */
    const stored = status.charAt(0).toUpperCase() + status.slice(1);
    const { error } = await supabase.from('orders').update({ status: stored }).eq('id', order.id);
    if (error) { flash(error.message); return; }
    setOrders((prev) => prev.map((o) => o.id === order.id ? { ...o, status: stored } : o)); flash(`Commande #${order.order_number} mise à jour.`);
  };
  const deleteOrder = async (order: DbOrder) => {
    if (!supabase || !window.confirm(`Supprimer la commande #${order.order_number} ?`)) return;
    const { error } = await supabase.from('orders').delete().eq('id', order.id);
    if (error) { flash(error.message); return; }
    setOrders((prev) => prev.filter((o) => o.id !== order.id)); flash('Commande supprimée.');
  };
  const signOut = async () => { if (supabase) await supabase.auth.signOut(); router.replace('/admin/login'); router.refresh(); };
  const saveCourier = async () => {
    if (!supabase) return;
    setSavingCourier(true);
    const { error } = await supabase.from('courier_settings').upsert({
      id: 1,
      active_courier: courierDraft.active_courier,
      sender_wilaya_id: Number(courierDraft.sender_wilaya_id) || 16,
      free_shipping_threshold_dzd: courierDraft.threshold.trim() === '' ? null : Number(courierDraft.threshold),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
    setSavingCourier(false);
    if (error) { flash(error.message); return; }
    flash('Paramètres de livraison enregistrés.');
  };
  const savePixels = async () => {
    if (!supabase) return;
    setSavingPixels(true);
    const { error } = await supabase.from('courier_settings').upsert({
      id: 1,
      meta_pixel_id: pixelDraft.meta.trim(),
      tiktok_pixel_id: pixelDraft.tiktok.trim(),
      pixel_enabled: pixelDraft.enabled,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
    setSavingPixels(false);
    if (error) { flash(error.message); return; }
    flash('Paramètres Pixels enregistrés.');
  };

  const saveAllRates = async () => {
    if (!supabase) return;
    setSavingTariffs(true);
    const rows = rates.map((r) => {
      const d = rateDrafts[r.wilaya_code] ?? { home: String(r.home_fee_dzd ?? 0), desk: String(r.stopdesk_fee_dzd ?? 0), active: r.is_active };
      return {
        wilaya_code: r.wilaya_code,
        wilaya_name_fr: r.wilaya_name_fr,
        wilaya_name_ar: r.wilaya_name_ar,
        home_fee_dzd: Number(d.home) || 0,
        stopdesk_fee_dzd: Number(d.desk) || 0,
        is_active: d.active,
      };
    });
    const { error } = await supabase.from('shipping_rates').upsert(rows, { onConflict: 'wilaya_code' });
    setSavingTariffs(false);
    if (error) { flash(error.message); return; }
    setRates((prev) => prev.map((r) => {
      const d = rateDrafts[r.wilaya_code];
      return d ? { ...r, home_fee_dzd: Number(d.home) || 0, stopdesk_fee_dzd: Number(d.desk) || 0, is_active: d.active } : r;
    }));
    setRatesDirty(false);
    flash('Tarifs des 58 wilayas enregistrés.');
  };

  const postYalidine = async (query: string) => {
    const res = await fetch(`/api/yalidine/sync?${query}`, { method: 'POST' });
    return res.json().catch(() => null) as Promise<{
      ok?: boolean; rate_limited?: boolean; retry_in_seconds?: number; failed_wilaya?: number; error?: string;
      quotas?: { second_quota_left?: number | null; minute_quota_left?: number | null; hour_quota_left?: number | null; day_quota_left?: number | null };
      updated_count?: number; centers_synced?: number; next_page?: number | null;
    } | null>;
  };

  const waitWithCountdown = async (seconds: number, note?: string) => {
    for (let s = seconds; s > 0; s--) {
      setSyncLabel(note ? `Limite Yalidine — nouvelle tentative dans ${s} s (${note})...` : `Limite Yalidine — nouvelle tentative dans ${s} s...`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };

  /** Tarifs en 3 chunks séquentiels (1–20, 21–40, 41–58) : 60 s de cooldown + reprise à failed_wilaya. */
  const runFeeChunks = async (): Promise<number> => {
    const chunks = [
      { start: 1, end: 20, label: 'Tarifs 1–20 / 58...' },
      { start: 21, end: 40, label: 'Tarifs 21–40 / 58...' },
      { start: 41, end: 58, label: 'Tarifs 41–58 / 58...' },
    ];
    let totalUpdated = 0;
    for (const chunk of chunks) {
      let start = chunk.start;
      let retries = 0;
      for (;;) {
        setSyncLabel(chunk.label);
        const data = await postYalidine(`step=fees&start=${start}&end=${chunk.end}`);
        if (data?.rate_limited) {
          retries += 1;
          const wait = data.retry_in_seconds ?? 60;
          if (retries > 5) throw new Error(data.error ?? `Limite de requêtes Yalidine atteinte — réessayez dans ${wait} s.`);
          const resumeFrom = Number(data.failed_wilaya) || start;
          await waitWithCountdown(wait, `reprise wilaya ${resumeFrom}`);
          start = resumeFrom; // reprendre exactement à la wilaya en échec
          continue;
        }
        if (!data || !data.ok) throw new Error(data?.error ?? 'Synchronisation des tarifs impossible.');
        totalUpdated += data.updated_count ?? 0;
        break;
      }
    }
    return totalUpdated;
  };

  const syncYalidine = async () => {
    setSyncingYalidine(true);
    try {
      // 1-3) Tarifs par chunks : Tarifs 1–20 / 21–40 / 41–58.
      const totalUpdated = await runFeeChunks();

      // 4) Bureaux Stop Desk (page suivante rythmée par le navigateur).
      let page = 1;
      let retries = 0;
      for (;;) {
        setSyncLabel('Bureaux Stop Desk...');
        const data = await postYalidine(page > 1 ? `step=centers&page=${page}` : 'step=centers');
        if (data?.rate_limited) {
          retries += 1;
          const wait = data.retry_in_seconds ?? 60;
          if (retries > 5) throw new Error(data.error ?? `Limite de requêtes Yalidine atteinte — réessayez dans ${wait} s.`);
          await waitWithCountdown(wait);
          continue;
        }
        if (!data || !data.ok) throw new Error(data?.error ?? 'Synchronisation des bureaux impossible.');
        if (!data.next_page) break;
        page = data.next_page;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }

      flash(`Synchronisé : ${totalUpdated} wilayas mises à jour.`);
      await loadData();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Synchronisation Yalidine impossible.');
    } finally {
      setSyncingYalidine(false);
      setSyncLabel(null);
    }
  };

  const syncYalidineFeesOnly = async () => {
    setSyncingYalidine(true);
    try {
      const totalUpdated = await runFeeChunks();
      flash(`Tarifs synchronisés : ${totalUpdated} wilayas mises à jour.`);
      await loadData();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Synchronisation Yalidine impossible.');
    } finally {
      setSyncingYalidine(false);
      setSyncLabel(null);
    }
  };

  const dispatchOrder = async (order: DbOrder) => {
    setDispatchingId(order.id);
    try {
      const res = await fetch('/api/yalidine/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: order.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { flash(data?.error ?? 'Expédition Yalidine impossible.'); return; }
      setOrders((prev) => prev.map((x) => x.id === order.id
        ? { ...x, tracking_code: data.tracking, bordereau_url: data.label || null, courier_provider: 'yalidine', courier_status: 'dispatched' }
        : x));
      flash(`Commande #${order.order_number} expédiée — tracking ${data.tracking}`);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Expédition Yalidine impossible.');
    } finally {
      setDispatchingId(null);
    }
  };

  const tabs: { id:Tab; label:string; icon: typeof ClipboardList }[] = [
    { id:'orders', label:'Commandes', icon:ClipboardList }, { id:'categories', label:'Catégories', icon:Tag }, { id:'catalog', label:'Catalogue', icon:Boxes }, { id:'banners', label:'Bannières', icon:ImageIcon }, { id:'shipping', label:'Livraison & Tarifs', icon:MapPinned },
  ];
  const dateFilters: Range[] = ['today','yesterday','7days','month','custom'];

  return <main className="admin-shell min-h-screen bg-[#0B0B0B] text-[#FAF8F5]">
    <aside className="admin-sidebar hidden lg:flex"><div className="px-6 pb-8 pt-7"><img src="/logo.svg" alt="Aline Abaya Couture" className="h-12 w-auto object-contain" /><div className="mt-2 text-[9px] uppercase tracking-[.2em] text-[#D4AF37]">Espace Abaya Couture</div></div><div className="px-3">{tabs.map(({id,label,icon:Icon})=><button key={id} onClick={()=>setTab(id)} className={`admin-nav ${tab===id?'active':''}`}><Icon size={17}/>{label}</button>)}</div><div className="mt-auto p-4"><div className="mb-3 rounded-xl bg-white/5 px-3 py-3 text-[10px] leading-5 text-white/55"><ShieldCheck size={14} className="mb-1 text-[#D4AF37]"/>Session sécurisée<br/>Accès administrateur</div><button onClick={signOut} className="admin-nav w-full"><LogOut size={16}/>Déconnexion</button></div></aside>
    <div className="admin-content"><header className="admin-topbar"><div className="flex items-center gap-3"><img src="/logo.svg" alt="Aline Abaya Couture" className="h-9 w-auto object-contain lg:hidden" /><div><p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#D4AF37]">Espace de gestion</p><h1 className="mt-0.5 text-[17px] font-semibold sm:text-[20px]">{tabs.find((x)=>x.id===tab)?.label}</h1></div></div><div className="flex items-center gap-3"><a href="/" className="hidden text-[11px] font-medium text-[#9A948A] hover:text-[#D4AF37] sm:block">← Voir la boutique</a><button onClick={signOut} className="flex h-9 items-center gap-2 rounded-lg border border-[#2E2E2E] px-3 text-[11px] font-semibold hover:bg-[#1C1C1C]"><LogOut size={14}/><span className="hidden sm:inline">Quitter</span></button></div></header>
      <div className="admin-main">
        {error && <div className="mb-5 rounded-xl border border-[#5B2B24] bg-[#2A1512] px-4 py-3 text-[12px] text-[#E88F80]">{error}</div>}
        {notice && <div className="admin-toast"><Check size={15}/>{notice}</div>}
        {loading ? <div className="admin-loading"><span className="admin-spinner"/>Chargement des données…</div> : <>
        {tab==='orders' && <>
          <div className="mb-5 flex flex-col justify-between gap-4 xl:flex-row xl:items-end"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#D4AF37]">Vue d’ensemble</p><h2 className="mt-1 font-serif text-[28px] font-medium sm:text-[34px]">Bonjour, admin.</h2><p className="mt-1 text-[12px] text-[#9A948A]">Suivez votre activité et vos commandes en un coup d’œil.</p></div><button onClick={exportCsv} className="flex h-10 items-center justify-center gap-2 self-start rounded-lg bg-[#D4AF37] px-4 text-[11px] font-semibold text-[#0B0B0B] transition hover:bg-[#E5C454] xl:self-auto"><ArrowDownToLine size={15}/>Exporter les commandes confirmées (CSV)</button></div>
          <div className="mb-5 flex flex-wrap items-center gap-2">{dateFilters.map((item)=><button key={item} onClick={()=>setRange(item)} className={`rounded-full border px-3.5 py-2 text-[10px] font-semibold transition ${range===item?'border-[#D4AF37] bg-[#D4AF37] text-[#0B0B0B]':'border-[#2E2E2E] bg-[#161616] text-[#C9C4BB] hover:border-[#D4AF37]'}`}>{rangeLabel[item]}</button>)}{range==='custom'&&<div className="flex flex-wrap gap-2"><input type="date" value={fromDate} onChange={(e)=>setFromDate(e.target.value)} className="admin-input !w-auto !py-2"/><span className="self-center text-xs text-[#9A948A]">à</span><input type="date" value={toDate} onChange={(e)=>setToDate(e.target.value)} className="admin-input !w-auto !py-2"/></div>}</div>
          <div className="mb-7 grid grid-cols-2 gap-3 xl:grid-cols-4">{[
            {label:'Total commandes',value:String(total),delta:growth(total,priorOrders.length),icon:ClipboardList,sub:'sur la période'},
            {label:'Chiffre confirmé',value:money(revenue),delta:growth(revenue,confirmedValue(priorOrders)),icon:CircleDollarSign,sub:'commandes confirmées'},
            {label:'Taux de confirmation',value:`${rate.toFixed(1)}%`,delta:growth(rate,prevRate),icon:BarChart3,sub:'confirmées / total'},
            {label:'En attente',value:String(pending),delta:growth(pending,priorOrders.filter((o)=>o.status==='pending').length),icon:Package,sub:'à traiter'},
          ].map((kpi)=><div key={kpi.label} className="admin-kpi"><div className="flex items-start justify-between"><span className="text-[10px] font-semibold text-[#9A948A] sm:text-[11px]">{kpi.label}</span><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#D4AF37]/15 text-[#D4AF37]"><kpi.icon size={16}/></span></div><div className="mt-3 break-words text-[21px] font-bold tracking-[-.04em] sm:text-[25px]" dir={kpi.label==='Chiffre confirmé'?'ltr':undefined} style={kpi.label==='Chiffre confirmé'?{unicodeBidi:'isolate'}:undefined}>{kpi.value}</div><div className="mt-2 flex items-center justify-between gap-1"><span className={`inline-flex items-center gap-1 text-[9px] font-bold ${kpi.delta.startsWith('-')?'text-[#E88F80]':'text-[#6FD39A]'}`}><ArrowUpRight size={12}/>{kpi.delta}</span><span className="truncate text-[9px] text-[#9A948A]">{kpi.sub}</span></div></div>)}</div>
          <section className="admin-panel"><div className="flex flex-col justify-between gap-3 border-b border-[#2A2A2A] px-4 py-4 sm:flex-row sm:items-center sm:px-5"><div><h3 className="text-[14px] font-semibold">Commandes récentes</h3><p className="mt-1 text-[10px] text-[#9A948A]">{filteredOrders.length} résultat(s) · {rangeLabel[range]}</p></div><div className="flex gap-2"><div className="relative min-w-0 flex-1 sm:w-[230px]"><Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-[#9A948A]"/><input className="admin-input !ps-9" placeholder="Nom ou téléphone…" value={search} onChange={(e)=>setSearch(e.target.value)}/></div><div className="relative"><select value={statusFilter} onChange={(e)=>setStatusFilter(e.target.value)} className="admin-input !w-[125px] appearance-none pe-7"><option value="all">Tous les statuts</option>{statuses.map(s=><option key={s}>{s}</option>)}</select><ChevronDown size={13} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[#9A948A]"/></div></div></div>
            <div className="overflow-x-auto"><table className="admin-table min-w-[800px]"><thead><tr><th>Commande</th><th>Client</th><th>Wilaya / Livraison</th><th>Montant</th><th>Date</th><th>Statut</th><th></th></tr></thead><tbody>
              {filteredOrders.length === 0 ? (
                <tr><td colSpan={7} className="py-12 text-center text-[12px] text-[#9A948A]">Aucune commande sur cette période.</td></tr>
              ) : filteredOrders.map((o) => (
                <tr key={o.id}>
                  <td><span className="font-bold">#{o.order_number}</span><span className="mt-1 block text-[9px] text-[#9A948A]">{Array.isArray(o.items) ? o.items.length : 0} article(s)</span></td>
                  <td><span className="font-semibold">{o.customer_name}</span><span className="mt-1 block text-[10px] text-[#9A948A]">{o.customer_phone ?? o.phone}</span></td>
                  <td><span className="font-semibold">{WILAYAS.find((w) => w.code === Number(o.wilaya_code))?.fr ?? o.wilaya_name ?? o.wilaya_code}</span><span className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${o.delivery_type === 'home' ? 'bg-[#D4AF37]/15 text-[#D4AF37]' : 'border border-[#2E2E2E] bg-[#1C1C1C] text-[#FAF8F5]'}`}>{o.delivery_type === 'home' ? 'À domicile' : 'Stop Desk'}</span></span><span className="mt-1 block text-[10px] text-[#9A948A]">{o.delivery_type === 'home' ? <>{o.commune}{o.address ? ` · ${o.address}` : ''}</> : <>{o.stopdesk_name ?? 'Bureau'}{o.commune ? ` · ${o.commune}` : ''}</>}</span>{(o.tracking_code || o.bordereau_url) && <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[9px]">{o.tracking_code && <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="rounded bg-[#1C1C1C] px-1.5 py-0.5 font-mono font-semibold text-[#D4AF37]">{o.tracking_code}</span>}{o.bordereau_url && <a href={o.bordereau_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-[#D4AF37] hover:underline">Bordereau<ArrowUpRight size={11}/></a>}</span>}</td>
                  <td dir="ltr" style={{ unicodeBidi: 'isolate' }} className="font-bold tabular-nums">{money(Number(o.total_dzd))}</td>
                  <td className="whitespace-nowrap text-[10px]">{dateLabel(o.created_at)}</td>
                  <td><select value={statusOf(o)} onChange={(e) => void changeStatus(o, e.target.value as Status)} className={`status-select status-${statusOf(o)}`}>{statuses.map((st) => <option key={st} value={st}>{st}</option>)}</select></td>
                  <td className="whitespace-nowrap">{statusOf(o) === 'confirmed' && !o.tracking_code && <button disabled={dispatchingId === o.id} onClick={() => void dispatchOrder(o)} title="Expédier via Yalidine Express" className="me-1 inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/50 px-2.5 py-1.5 text-[10px] font-bold text-[#D4AF37] transition hover:bg-[#D4AF37]/10 disabled:opacity-50"><Truck size={13}/>{dispatchingId === o.id ? '…' : 'Expédier Yalidine'}</button>}{o.tracking_code && o.bordereau_url && <a href={o.bordereau_url} target="_blank" rel="noopener noreferrer" title="Imprimer le bordereau Yalidine" className="me-1 inline-flex items-center gap-1 rounded-lg border border-[#2E2E2E] px-2.5 py-1.5 text-[10px] font-bold text-[#FAF8F5] transition hover:bg-[#1C1C1C]">Imprimer Bordereau</a>}<button onClick={() => void deleteOrder(o)} title="Supprimer" className="rounded-lg p-2 text-[#9A948A] transition hover:bg-[#3A1B17] hover:text-[#E88F80]"><Trash2 size={15}/></button></td>
                </tr>
              ))}
            </tbody></table></div>
          </section>
        </>}
        {tab==='categories'&&<CategoriesPanel categories={categories} products={products} supabase={supabase} flash={flash} onRefresh={()=>void loadData()} />}
        {tab==='catalog'&&<section><div className="mb-5 flex items-end justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#D4AF37]">Gestion boutique</p><h2 className="mt-1 font-serif text-[29px]">Catalogue produits</h2><p className="mt-1 text-[11px] text-[#9A948A]">{products.length} produits dans votre boutique</p></div><button onClick={()=>setProductModal('new')} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-3 text-[11px] font-bold text-[#0B0B0B]"><Plus size={15}/>Nouveau produit</button></div><div className="admin-panel overflow-hidden"><div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">{products.map((p)=><article key={p.id} className="rounded-xl border border-[#2A2A2A] bg-[#0F0F0F] p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-[13px] font-semibold">{p.title_fr}</h3><p className="mt-1 truncate text-[11px] text-[#9A948A]" dir="rtl">{p.title_ar}</p></div><span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-bold ${p.in_stock?'bg-[#143323] text-[#6FD39A]':'bg-[#3A1B17] text-[#E88F80]'}`}>{p.in_stock?'En stock':'Épuisé'}</span></div><div className="mt-4 flex items-end justify-between"><div><b dir="ltr" style={{ unicodeBidi: 'isolate' }} className="block text-[13px] tabular-nums">{money(Number(p.price_dzd))}</b><span className="mt-1 block text-[9px] text-[#9A948A]">{categories.find(c=>c.id===p.category_id)?.name_fr??'Sans catégorie'} · {(p.color_variants ?? p.colors ?? []).length} couleur(s)</span></div><div className="flex gap-1.5"><button onClick={()=>setProductModal(p)} className="rounded-lg border border-[#2E2E2E] p-2 hover:bg-[#1C1C1C]" title="Modifier"><Pencil size={14}/></button><button onClick={()=>void (async()=>{if(!supabase||!confirm(`Supprimer « ${p.title_fr} » ?`))return; const {error}=await supabase.from('products').delete().eq('id',p.id); if(error)flash(error.message);else{setProducts(x=>x.filter(y=>y.id!==p.id));flash('Produit supprimé.')}})()} className="rounded-lg border border-[#2E2E2E] p-2 text-[#E88F80] hover:bg-[#3A1B17]" title="Supprimer"><Trash2 size={14}/></button></div></div></article>)}{products.length===0&&<div className="col-span-full py-16 text-center text-[12px] text-[#9A948A]">Aucun produit pour le moment.</div>}</div></div></section>}
        {tab==='banners'&&<section><div className="mb-5 flex items-end justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#D4AF37]">Accueil de la boutique</p><h2 className="mt-1 font-serif text-[29px]">Bannières hero</h2><p className="mt-1 text-[11px] text-[#9A948A]">Gérez le carrousel principal en français et en arabe.</p></div><button onClick={()=>setBannerModal('new')} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-3 text-[11px] font-bold text-[#0B0B0B]"><Plus size={15}/>Ajouter une bannière</button></div><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{banners.map((b)=><article key={b.id} className="admin-panel overflow-hidden"><div className="relative h-[180px] bg-[#0F0F0F]"><img src={b.image_url} alt="" className="h-full w-full object-cover"/><span className={`absolute start-3 top-3 rounded-full px-2.5 py-1 text-[9px] font-bold ${b.is_active?'bg-[#D4AF37] text-[#0B0B0B]':'bg-[#161616]/90 text-[#C9C4BB]'}`}>{b.is_active?'Active':'Inactive'}</span></div><div className="p-4"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate text-[13px] font-semibold">{b.title_fr}</h3><p dir="rtl" className="mt-1 truncate text-[12px] text-[#9A948A]">{b.title_ar}</p><p className="mt-2 text-[9px] text-[#9A948A]">Lien catégorie : {b.link_url ?? b.link_slug ?? '—'}</p></div><button onClick={()=>setBannerModal(b)} className="rounded-lg border border-[#2E2E2E] p-2 hover:bg-[#1C1C1C]" title="Modifier"><Pencil size={14}/></button></div><div className="mt-3 flex items-center justify-between border-t border-[#2A2A2A] pt-3"><span className="text-[10px] text-[#9A948A]">Afficher sur la boutique</span><button onClick={()=>void (async()=>{if(!supabase)return;const {error}=await supabase.from('banners').update({is_active:!b.is_active}).eq('id',b.id);if(error)flash(error.message);else{setBanners(x=>x.map(y=>y.id===b.id?{...y,is_active:!y.is_active}:y));flash('État de la bannière mis à jour.')}})()} className={`relative h-6 w-11 rounded-full transition ${b.is_active?'bg-[#D4AF37]':'bg-[#3A3A3A]'}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${b.is_active?'end-1':'start-1'}`}/></button></div><button onClick={()=>void (async()=>{if(!supabase||!confirm('Supprimer cette bannière ?'))return;const {error}=await supabase.from('banners').delete().eq('id',b.id);if(error)flash(error.message);else{setBanners(x=>x.filter(y=>y.id!==b.id));flash('Bannière supprimée.')}})()} className="mt-3 flex items-center gap-1 text-[10px] font-semibold text-[#E88F80]"><Trash2 size={13}/>Supprimer</button></div></article>)}{banners.length===0&&<div className="admin-panel col-span-full py-16 text-center text-[12px] text-[#9A948A]">Aucune bannière créée. Ajoutez une image hero pour l’accueil.</div>}</div></section>}
        {tab==='shipping'&&<section>
        <div className="mb-5"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#D4AF37]">Tarification nationale</p><h2 className="mt-1 font-serif text-[29px]">Livraison &amp; Tarifs</h2><p className="mt-1 text-[11px] text-[#9A948A]">Courrier actif, wilaya d’expédition, seuil de livraison gratuite et tarifs des 58 wilayas (à domicile / stop desk).</p></div>

        {/* courier_settings (id = 1) */}
        <div className="admin-panel mb-5 p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#2A2A2A] pb-3"><span className="text-[11px] font-semibold">Paramètres de livraison</span><span className="rounded bg-[#1C1C1C] px-2 py-0.5 text-[9px] text-[#9A948A]">courier_settings · id 1</span></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">Courrier actif</span><span className="relative block"><select className="admin-input appearance-none pe-7" value={courierDraft.active_courier} onChange={(e)=>setCourierDraft(x=>({...x,active_courier:e.target.value}))}><option value="manual">manuel</option><option value="yalidine">yalidine</option><option value="maystro">maystro</option><option value="dhd">dhd</option></select><ChevronDown size={13} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[#9A948A]"/></span></label>
            <label><span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">Wilaya d’expédition</span><span className="relative block"><select className="admin-input appearance-none pe-7" value={courierDraft.sender_wilaya_id} onChange={(e)=>setCourierDraft(x=>({...x,sender_wilaya_id:e.target.value}))}>{WILAYAS.map((w)=><option key={w.code} value={w.code}>{String(w.code).padStart(2,'0')} — {w.fr}</option>)}</select><ChevronDown size={13} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-[#9A948A]"/></span></label>
            <label><span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">Livraison gratuite à partir de (DA, optionnel)</span><input inputMode="numeric" className="admin-input" placeholder="Ex. 20000" value={courierDraft.threshold} onChange={(e)=>setCourierDraft(x=>({...x,threshold:e.target.value}))}/></label>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#2A2A2A] pt-4">
            <div className="text-[10px] leading-5 text-[#9A948A]">Dernière synchronisation Yalidine : <b className="text-[#FAF8F5]">{lastSyncedAt ? new Date(lastSyncedAt).toLocaleString('fr-FR') : 'jamais'}</b><br/><Num>{communesTotal}</Num> communes officielles · <Num>{totalDesks}</Num> stop desks stockés</div>
            <div className="flex flex-wrap gap-2">
              <button disabled={syncingYalidine} onClick={()=>void syncYalidine()} className="flex items-center gap-2 rounded-lg border border-[#D4AF37]/60 px-4 py-2.5 text-[11px] font-bold text-[#D4AF37] transition hover:bg-[#D4AF37]/10 disabled:opacity-50"><RefreshCw size={14} className={syncingYalidine ? 'animate-spin' : ''}/>{syncingYalidine?(syncLabel??'Synchronisation…'):'Synchroniser avec Yalidine'}</button>
              <button disabled={syncingYalidine} onClick={()=>void syncYalidineFeesOnly()} className="flex items-center gap-2 rounded-lg border border-[#2A2A2A] px-4 py-2.5 text-[11px] font-bold text-[#9A948A] transition hover:border-[#D4AF37]/60 hover:text-[#D4AF37] disabled:opacity-50">Synchroniser les tarifs uniquement</button>
              <button disabled={savingCourier} onClick={()=>void saveCourier()} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Check size={14}/>{savingCourier?'Enregistrement…':'Enregistrer les paramètres'}</button>
            </div>
          </div>
        </div>

        {/* Marketing pixels (Meta + TikTok) */}
        <div className="admin-panel mb-5 p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#2A2A2A] pb-3"><span className="text-[11px] font-semibold">Pixels &amp; Tracking</span><span className="rounded bg-[#1C1C1C] px-2 py-0.5 text-[9px] text-[#9A948A]">courier_settings · id 1</span></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">Meta Pixel ID</span><input inputMode="numeric" className="admin-input" placeholder="123456789012345" value={pixelDraft.meta} onChange={(e)=>setPixelDraft(x=>({...x,meta:e.target.value}))}/></label>
            <label><span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">TikTok Pixel ID</span><input className="admin-input" placeholder="CXXXXXXXXXXXXXXXXX" value={pixelDraft.tiktok} onChange={(e)=>setPixelDraft(x=>({...x,tiktok:e.target.value}))}/></label>
            <div>
              <span className="mb-1.5 block text-[10px] font-semibold text-[#9A948A]">Activer le suivi Pixel</span>
              <button type="button" role="switch" aria-checked={pixelDraft.enabled} onClick={()=>setPixelDraft(x=>({...x,enabled:!x.enabled}))} className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-[13px] font-semibold transition ${pixelDraft.enabled ? 'border-[#D4AF37]/60 bg-[#D4AF37]/10 text-[#D4AF37]' : 'border-[#2E2E2E] bg-[#0F0F0F] text-[#9A948A]'}`}>
                <span>{pixelDraft.enabled ? 'Activé' : 'Désactivé'}</span>
                <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${pixelDraft.enabled ? 'bg-[#D4AF37]' : 'bg-[#2E2E2E]'}`}><span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#0B0B0B] transition ${pixelDraft.enabled ? 'translate-x-[18px]' : 'translate-x-1'}`}/></span>
              </button>
            </div>
          </div>
          <div className="mt-4 flex justify-end border-t border-[#2A2A2A] pt-4">
            <button disabled={savingPixels} onClick={()=>void savePixels()} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Check size={14}/>{savingPixels?'Enregistrement…':'Enregistrer les pixels'}</button>
          </div>
        </div>

        {/* shipping_rates — 58 wilayas */}
        <div className="admin-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2A2A] px-4 py-3">
            <div className="relative min-w-0 flex-1 sm:w-[260px]"><Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-[#9A948A]"/><input className="admin-input !ps-9" placeholder="Rechercher une wilaya (nom ou code)…" value={rateSearch} onChange={(e)=>setRateSearch(e.target.value)}/></div>
            <div className="flex flex-wrap items-center gap-3"><span className="text-[9px] text-[#9A948A]"><Num>{filteredWilayas.length}</Num> / <Num>58</Num> wilayas · Stop Desks stockés : <Num>{totalDesks}</Num></span><button disabled={savingTariffs || !ratesDirty} onClick={()=>void saveAllRates()} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Check size={14}/>{savingTariffs?'Enregistrement…':'Enregistrer les tarifs'}</button></div>
          </div>
          <div className="overflow-x-auto"><table className="admin-table min-w-[860px]"><thead><tr><th>Code</th><th>Wilaya</th><th>À domicile (DA)</th><th>Stop desk (DA)</th><th>Stop Desks</th><th>Active</th></tr></thead><tbody>{filteredWilayas.length===0&&<tr><td colSpan={6} className="py-12 text-center text-[12px] text-[#9A948A]">Aucune wilaya ne correspond à « {rateSearch} ».</td></tr>}{filteredWilayas.map((w)=>{const draft=rateDrafts[w.code]??{home:'0',desk:'0',active:true};const deskCount=rates.find((r)=>r.wilaya_code===w.code)?.stopdesks?.length??0;return <tr key={w.code}><td className="font-bold"><Num>{String(w.code).padStart(2,'0')}</Num></td><td><span className="font-semibold">{w.fr}</span><span dir="rtl" className="ms-2 text-[10px] text-[#9A948A]">{w.ar}</span></td><td><input inputMode="numeric" value={draft.home} onChange={(e)=>{setRatesDirty(true);setRateDrafts(x=>({...x,[w.code]:{...draft,home:e.target.value}}));}} className="admin-input !w-[115px]" dir="ltr"/></td><td><input inputMode="numeric" value={draft.desk} onChange={(e)=>{setRatesDirty(true);setRateDrafts(x=>({...x,[w.code]:{...draft,desk:e.target.value}}));}} className="admin-input !w-[115px]" dir="ltr"/></td><td>{deskCount>0?<span className="inline-flex items-center gap-1 rounded-full bg-[#143323] px-2 py-0.5 text-[9px] font-bold text-[#6FD39A]"><Num>{deskCount}</Num> Stop Desk{deskCount>1?'s':''}</span>:<span className="text-[9px] text-[#6E6A63]"><Num>0</Num></span>}</td><td><button onClick={()=>{setRatesDirty(true);setRateDrafts(x=>({...x,[w.code]:{...draft,active:!draft.active}}));}} aria-pressed={draft.active} className={`relative h-6 w-11 rounded-full transition ${draft.active?'bg-[#D4AF37]':'bg-[#3A3A3A]'}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${draft.active?'end-1':'start-1'}`}/></button></td></tr>;})}</tbody></table></div>
        </div>
      </section>}
        </>}
      </div>
    </div>
    {productModal&&<ProductEditor product={productModal==='new'?null:productModal} categories={categories} onClose={()=>setProductModal(null)} onSaved={(p)=>{setProducts(old=>p.id? [p,...old.filter(x=>x.id!==p.id)]:[p,...old]);setProductModal(null);flash('Produit enregistré.')}}/>}
    {bannerModal&&<BannerEditor banner={bannerModal==='new'?null:bannerModal} onClose={()=>setBannerModal(null)} onSaved={(b)=>{setBanners(old=>b.id?[b,...old.filter(x=>x.id!==b.id)]:[b,...old]);setBannerModal(null);flash('Bannière enregistrée.')}}/>}
  </main>;
}

function ProductEditor({ product, categories, onClose, onSaved }: { product: DbProduct|null; categories:Category[]; onClose:()=>void; onSaved:(p:DbProduct)=>void }) {
  const supabase=createSupabaseBrowserClient(); const [busy,setBusy]=useState(false); const [uploading,setUploading]=useState(false); const [error,setError]=useState('');
  const [titleFr,setTitleFr]=useState(product?.title_fr??''); const [titleAr,setTitleAr]=useState(product?.title_ar??'');
  const [descFr,setDescFr]=useState(product?.description_fr??''); const [descAr,setDescAr]=useState(product?.description_ar??'');
  const [price,setPrice]=useState(String(product?.price_dzd??'')); const [oldPrice,setOldPrice]=useState((product?.old_price_dzd ?? product?.original_price_dzd)==null?'':String(product?.old_price_dzd ?? product?.original_price_dzd));
  const [categoryId,setCategoryId]=useState(product?.category_id??categories.find((c) => c.is_active)?.id??''); const categoryOptions = categories.filter((c) => c.is_active || c.id === categoryId); const [sizes,setSizes]=useState((product?.sizes??[]).join(', ')); const [stock,setStock]=useState(product?.in_stock??true);
  const [colors,setColors]=useState<ColorForm[]>((product?.color_variants ?? product?.colors ?? []).map(c=>({name_fr:c.name_fr??'',name_ar:c.name_ar??'',hex:c.hex??'#D4AF37',images:(c.images??[]).join('\n')})));
  const save=async(e:React.FormEvent)=>{e.preventDefault();if(!supabase||uploading||busy)return;setBusy(true);setError('');const payload={title_fr:titleFr.trim(),title_ar:titleAr.trim(),description_fr:descFr.trim(),description_ar:descAr.trim(),price_dzd:Number(price),old_price_dzd:oldPrice?Number(oldPrice):null,category_id:categoryId,sizes:sizes.split(',').map(x=>x.trim()).filter(Boolean),color_variants:colors.filter(c=>c.name_fr||c.name_ar||c.images).map(c=>({name_fr:c.name_fr,name_ar:c.name_ar,hex:c.hex,images:c.images.split(/[\n,]+/).map(s=>s.trim()).filter(Boolean)})),in_stock:stock};const result=product?await supabase.from('products').update(payload).eq('id',product.id).select().single():await supabase.from('products').insert(payload).select().single();setBusy(false);if(result.error){setError(result.error.message);return;}onSaved(result.data as DbProduct);};
  const label='mb-1.5 block text-[10px] font-semibold text-[#9A948A]';
  return <div className="admin-modal-backdrop" onMouseDown={(e)=>e.currentTarget===e.target&&!uploading&&onClose()}><form onSubmit={save} className="admin-modal max-h-[92vh] overflow-y-auto"><div className="flex items-center justify-between border-b border-[#2A2A2A] px-5 py-4"><div><h2 className="font-serif text-[22px]">{product?'Modifier le produit':'Nouveau produit'}</h2><p className="mt-1 text-[10px] text-[#9A948A]">Informations catalogue bilingues et variantes.</p></div><button type="button" onClick={onClose} disabled={uploading} className="rounded-full p-2 hover:bg-[#1C1C1C]"><X size={17}/></button></div><div className="space-y-4 p-5"><div className="grid gap-3 sm:grid-cols-2"><label><span className={label}>Titre français *</span><input required className="admin-input" value={titleFr} onChange={e=>setTitleFr(e.target.value)}/></label><label><span className={label}>العنوان بالعربية *</span><input required dir="rtl" className="admin-input" value={titleAr} onChange={e=>setTitleAr(e.target.value)}/></label><label><span className={label}>Description française *</span><textarea required rows={3} className="admin-input resize-y" value={descFr} onChange={e=>setDescFr(e.target.value)}/></label><label><span className={label}>الوصف بالعربية *</span><textarea required dir="rtl" rows={3} className="admin-input resize-y" value={descAr} onChange={e=>setDescAr(e.target.value)}/></label></div><div className="grid gap-3 sm:grid-cols-3"><label><span className={label}>Prix DZD *</span><input required min="0" type="number" className="admin-input" value={price} onChange={e=>setPrice(e.target.value)}/></label><label><span className={label}>Ancien prix (optionnel)</span><input min="0" type="number" className="admin-input" value={oldPrice} onChange={e=>setOldPrice(e.target.value)}/></label><label><span className={label}>Catégorie *</span><select required className="admin-input" value={categoryId} onChange={e=>setCategoryId(e.target.value)}>{categoryOptions.length===0&&<option value="" disabled>Sélectionnez une catégorie</option>}{categoryOptions.map(c=><option key={c.id} value={c.id}>{c.name_fr}{c.is_active?'':' (inactive)'}</option>)}</select></label></div><div><label className={label}>Tailles abaya · séparées par virgules</label><input className="admin-input" placeholder="52, 54, 56, 58, 60" value={sizes} onChange={e=>setSizes(e.target.value)}/></div><label className="flex items-center gap-2 text-[11px] font-semibold"><input type="checkbox" checked={stock} onChange={e=>setStock(e.target.checked)} className="accent-[#D4AF37]"/>En stock</label>
    <div className="border-t border-[#2A2A2A] pt-4"><div className="mb-3 flex items-center justify-between"><div><h3 className="text-[12px] font-bold">Variantes couleur</h3><p className="mt-1 text-[9px] text-[#9A948A]">Hex et une URL d’image par ligne.</p></div><button type="button" onClick={()=>setColors(x=>[...x,{name_fr:'',name_ar:'',hex:'#C8B49A',images:''}])} className="flex items-center gap-1 rounded-lg border border-[#2E2E2E] px-3 py-2 text-[10px] font-bold"><Plus size={13}/>Ajouter une couleur</button></div>{colors.map((c,i)=><div key={i} className="mb-3 rounded-xl border border-[#2A2A2A] bg-[#0F0F0F] p-3"><div className="mb-3 flex items-center justify-between"><span className="text-[10px] font-bold text-[#D4AF37]">Couleur {i+1}</span><button type="button" onClick={()=>setColors(x=>x.filter((_,n)=>n!==i))} disabled={uploading} className="text-[#E88F80]"><Trash2 size={14}/></button></div><div className="grid gap-2 sm:grid-cols-2"><input className="admin-input" placeholder="Nom FR" value={c.name_fr} onChange={e=>setColors(x=>x.map((v,n)=>n===i?{...v,name_fr:e.target.value}:v))}/><input dir="rtl" className="admin-input" placeholder="الاسم AR" value={c.name_ar} onChange={e=>setColors(x=>x.map((v,n)=>n===i?{...v,name_ar:e.target.value}:v))}/><div className="flex gap-2"><input type="color" value={c.hex} onChange={e=>setColors(x=>x.map((v,n)=>n===i?{...v,hex:e.target.value}:v))} className="h-10 w-12 rounded-lg border border-[#2E2E2E] bg-white p-1"/><input className="admin-input" value={c.hex} onChange={e=>setColors(x=>x.map((v,n)=>n===i?{...v,hex:e.target.value}:v))}/></div><div className="flex min-w-0 flex-wrap items-start gap-2"><textarea className="admin-input min-w-0 flex-1 resize-y" rows={2} placeholder="https://image… (une URL par ligne)" value={c.images} onChange={e=>setColors(x=>x.map((v,n)=>n===i?{...v,images:e.target.value}:v))}/><ImageUpload folder="products" multiple disabled={uploading} onUploadingChange={setUploading} urls={c.images.split(/[\n,]+/).map(s=>s.trim()).filter(Boolean)} onAppend={url=>setColors(x=>x.map((v,n)=>n===i?{...v,images:[v.images.trim(),url].filter(Boolean).join('\n')}:v))} onRemove={index=>setColors(x=>x.map((v,n)=>n===i?{...v,images:v.images.split(/[\n,]+/).map(s=>s.trim()).filter(Boolean).filter((_,j)=>j!==index).join('\n')}:v))}/></div></div></div>)}</div>{error&&<p className="rounded-lg border border-[#5B2B24] bg-[#2A1512] px-3 py-2 text-[11px] text-[#E88F80]">{error}</p>}</div><div className="flex justify-end gap-2 border-t border-[#2A2A2A] px-5 py-4"><button type="button" onClick={onClose} disabled={uploading} className="rounded-lg border border-[#2E2E2E] px-4 py-2.5 text-[11px] font-semibold">Annuler</button><button disabled={busy||uploading} className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-[11px] font-bold text-[#0B0B0B] disabled:opacity-50">{busy?'Enregistrement…':'Enregistrer'}</button></div></form></div>;
}

function BannerEditor({ banner, onClose, onSaved }: { banner:DbBanner|null; onClose:()=>void; onSaved:(b:DbBanner)=>void }) {
  const supabase=createSupabaseBrowserClient(); const [busy,setBusy]=useState(false); const [uploading,setUploading]=useState(false); const [error,setError]=useState('');
  const [image,setImage]=useState(banner?.image_url??'');const [titleFr,setTitleFr]=useState(banner?.title_fr??'');const [titleAr,setTitleAr]=useState(banner?.title_ar??'');const [subtitleFr,setSubtitleFr]=useState(banner?.subtitle_fr??'');const [subtitleAr,setSubtitleAr]=useState(banner?.subtitle_ar??'');const [slug,setSlug]=useState(banner?.link_url ?? banner?.link_slug ?? '');const [active,setActive]=useState(banner?.is_active??true);
  const save=async(e:React.FormEvent)=>{e.preventDefault();if(!supabase||uploading||busy)return;setBusy(true);setError('');const payload={image_url:image.trim(),title_fr:titleFr.trim(),title_ar:titleAr.trim(),subtitle_fr:subtitleFr.trim(),subtitle_ar:subtitleAr.trim(),link_url:slug.trim(),is_active:active};const result=banner?await supabase.from('banners').update(payload).eq('id',banner.id).select().single():await supabase.from('banners').insert(payload).select().single();setBusy(false);if(result.error)setError(result.error.message);else onSaved(result.data as DbBanner);};
  const label='mb-1.5 block text-[10px] font-semibold text-[#9A948A]';
  return <div className="admin-modal-backdrop" onMouseDown={e=>e.currentTarget===e.target&&!uploading&&onClose()}><form onSubmit={save} className="admin-modal max-w-[520px]"><div className="flex items-center justify-between border-b border-[#2A2A2A] px-5 py-4"><div><h2 className="font-serif text-[22px]">{banner?'Modifier la bannière':'Ajouter une bannière'}</h2><p className="mt-1 text-[10px] text-[#9A948A]">Le carrousel boutique utilise les bannières actives.</p></div><button type="button" onClick={onClose} disabled={uploading} className="rounded-full p-2 hover:bg-[#1C1C1C]"><X size={17}/></button></div><div className="space-y-3.5 p-5"><div><label className={label} htmlFor="banner-image">URL de l’image *</label><div className="flex flex-wrap items-start gap-2"><input id="banner-image" required type="url" className="admin-input min-w-0 flex-1" placeholder="https://…" value={image} onChange={e=>setImage(e.target.value)}/><ImageUpload folder="banners" disabled={uploading} onUploadingChange={setUploading} urls={image.trim()?[image.trim()]:[]} onAppend={setImage} onRemove={()=>setImage('')}/></div></div><div className="grid gap-3 sm:grid-cols-2"><label><span className={label}>Titre français *</span><input required className="admin-input" value={titleFr} onChange={e=>setTitleFr(e.target.value)}/></label><label><span className={label}>العنوان بالعربية *</span><input required dir="rtl" className="admin-input" value={titleAr} onChange={e=>setTitleAr(e.target.value)}/></label><label><span className={label}>Sous-titre français</span><input className="admin-input" placeholder="Livraison 58 wilayas…" value={subtitleFr} onChange={e=>setSubtitleFr(e.target.value)}/></label><label><span className={label}>العنوان الفرعي بالعربية</span><input dir="rtl" className="admin-input" placeholder="توصيل 58 ولاية…" value={subtitleAr} onChange={e=>setSubtitleAr(e.target.value)}/></label></div><label className="block"><span className={label}>Lien / slug de catégorie *</span><input required className="admin-input" placeholder="#catalogue" value={slug} onChange={e=>setSlug(e.target.value)}/></label><label className="flex items-center gap-2 text-[11px] font-semibold"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)} className="accent-[#D4AF37]"/>Bannière active</label>{error&&<p className="rounded-lg border border-[#5B2B24] bg-[#2A1512] px-3 py-2 text-[11px] text-[#E88F80]">{error}</p>}</div><div className="flex justify-end gap-2 border-t border-[#2A2A2A] px-5 py-4"><button type="button" onClick={onClose} disabled={uploading} className="rounded-lg border border-[#2E2E2E] px-4 py-2.5 text-[11px] font-semibold">Annuler</button><button disabled={busy||uploading} className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-[11px] font-bold text-[#0B0B0B] disabled:opacity-50">{busy?'Enregistrement…':'Enregistrer'}</button></div></form></div>;
}


/* ————————————————— Catégories (CRUD + boutique de démonstration) ————————————————— */
function CategoriesPanel({ categories, products, supabase, flash, onRefresh }: {
  categories: Category[]; products: DbProduct[]; supabase: ReturnType<typeof createSupabaseBrowserClient>;
  flash: (message: string, tone?: 'ok'|'bad'|'info') => void; onRefresh: () => void | Promise<void>;
}) {
  const label = 'mb-1.5 block text-[10px] font-semibold text-[#9A948A]';
  const [nameFr, setNameFr] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [sortOrder, setSortOrder] = useState('0');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [demoBusy, setDemoBusy] = useState<'fill'|'clear'|null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || saving) return;
    if (!nameFr.trim() || !nameAr.trim() || !slug.trim()) return;
    setSaving(true);
    const { error } = await supabase.from('categories').insert({
      name_fr: nameFr.trim(), name_ar: nameAr.trim(), slug: slug.trim(),
      sort_order: Number(sortOrder) || 0, is_active: active,
    });
    setSaving(false);
    if (error) { flash(error.message.includes('categories_slug_key') ? 'Ce slug existe déjà.' : error.message, 'bad'); return; }
    setNameFr(''); setNameAr(''); setSlug(''); setSlugTouched(false); setSortOrder('0'); setActive(true);
    await onRefresh();
    flash('Catégorie ajoutée — visible immédiatement en boutique.');
  };

  const toggleActive = async (c: Category) => {
    if (!supabase) return;
    const { error } = await supabase.from('categories').update({ is_active: !c.is_active }).eq('id', c.id);
    if (error) { flash(error.message, 'bad'); return; }
    await onRefresh();
    flash(`${c.name_fr} — ${!c.is_active ? 'activée en boutique' : 'masquée de la boutique'}.`);
  };

  const remove = async (c: Category) => {
    if (!supabase) return;
    const count = products.filter((p) => p.category_id === c.id).length;
    if (!window.confirm(`Supprimer la catégorie « ${c.name_fr} » ?${count ? ` ${count} produit(s) seront désassociés (restent visibles sans catégorie).` : ''}`)) return;
    const { error } = await supabase.from('categories').delete().eq('id', c.id);
    if (error) { flash(error.message, 'bad'); return; }
    await onRefresh();
    flash('Catégorie supprimée.');
  };

  /* Demo seed: cleanup first (so re-running never hits the slug unique constraint) */
  const clearDemoRows = async (): Promise<boolean> => {
    if (!supabase) return false;
    const { error: prodErr } = await supabase.from('products').delete().in('title_fr', DEMO_PRODUCTS.map((p) => p.title_fr));
    if (prodErr) { flash(prodErr.message, 'bad'); return false; }
    const { error: catErr } = await supabase.from('categories').delete().in('slug', DEMO_CATEGORIES.map((c) => c.slug));
    if (catErr) { flash(catErr.message, 'bad'); return false; }
    return true;
  };

  const fillDemo = async () => {
    if (!supabase || demoBusy) return;
    if (!window.confirm('Remplir la boutique avec les exemples UAE Abayas ? (4 catégories, 6 produits, 8 avis — remplace les exemples déjà présents)')) return;
    setDemoBusy('fill');
    try {
      if (!(await clearDemoRows())) return;
      const { data: catRows, error: catErr } = await supabase.from('categories').insert(DEMO_CATEGORIES).select('id,slug');
      if (catErr) { flash(catErr.message, 'bad'); return; }
      const idBySlug: Record<string, string> = {};
      (catRows ?? []).forEach((r) => { idBySlug[r.slug] = r.id; });
      const productRows = DEMO_PRODUCTS.map((p) => ({
        category_id: idBySlug[p.catSlug] ?? null,
        title_fr: p.title_fr, title_ar: p.title_ar,
        description_fr: p.description_fr, description_ar: p.description_ar,
        price_dzd: p.price_dzd, old_price_dzd: p.old_price_dzd,
        sizes: ['52', '54', '56', '58', '60'],
        color_variants: p.colors.map((c) => ({ name_fr: c.name_fr, name_ar: c.name_ar, hex: c.hex, images: [c.img] })),
        in_stock: true, is_featured: false, sort_order: p.sort_order,
      }));
      const { data: prodRows, error: prodErr } = await supabase.from('products').insert(productRows).select('id,title_fr');
      if (prodErr) { flash(prodErr.message, 'bad'); return; }
      const idByTitle: Record<string, string> = {};
      (prodRows ?? []).forEach((r) => { idByTitle[r.title_fr] = r.id; });
      const reviewRows = DEMO_REVIEWS
        .filter((r) => idByTitle[r.title_fr])
        .map((r) => ({
          product_id: idByTitle[r.title_fr], customer_name: r.name, wilaya_name: r.wilaya,
          rating: r.rating, comment: r.comment, is_approved: true,
        }));
      if (reviewRows.length) {
        const { error: revErr } = await supabase.from('product_reviews').insert(reviewRows);
        if (revErr) { flash(revErr.message, 'bad'); return; }
      }
      await onRefresh();
      flash('Boutique remplie : 4 catégories UAE, 6 abayas, 8 avis clients approuvés.');
    } finally { setDemoBusy(null); }
  };

  const removeDemo = async () => {
    if (!supabase || demoBusy) return;
    if (!window.confirm('Supprimer les exemples ? (produits, avis associés et catégories de démonstration)')) return;
    setDemoBusy('clear');
    try {
      if (!(await clearDemoRows())) return;
      await onRefresh();
      flash('Exemples supprimés. La boutique est prête pour vos vraies photos.');
    } finally { setDemoBusy(null); }
  };

  return <>
    <section>
      <div className="mb-5">
        <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#D4AF37]">Navigation boutique</p>
        <h2 className="mt-1 font-serif text-[29px]">Catégories</h2>
        <p className="mt-1 text-[11px] text-[#9A948A]"><Num>{categories.length}</Num> catégories · les catégories <b className="text-[#FAF8F5]">actives</b> apparaissent immédiatement dans les filtres de la boutique et dans la liste déroulante des produits.</p>
      </div>

      {/* Demo seed actions */}
      <div className="mb-5 rounded-xl border border-[#D4AF37]/40 bg-[#161616] p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[.16em] text-[#D4AF37]"><Sparkles size={13}/> Boutique de démonstration</p>
            <h3 className="mt-1.5 font-serif text-[19px] text-[#FAF8F5]">Remplir avec des exemples (UAE Abayas)</h3>
            <p className="mt-1 max-w-[560px] text-[11px] leading-5 text-[#9A948A]">Insère <Num>4</Num> catégories de luxe émiratis, <Num>6</Num> abayas bilingues (prix DZD remisés <Num>-15 %</Num> à <Num>-25 %</Num>, tailles <Num>52-60</Num>, variantes couleur avec photos <Num>3:4</Num>) et <Num>8</Num> avis clients d’Alger, Oran, Constantine et Sétif. Remplacez-les par vos vraies photos ensuite.</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button disabled={!!demoBusy} onClick={()=>void fillDemo()} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-3 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Sparkles size={15}/>{demoBusy==='fill'?'Insertion…':'Remplir avec des exemples (UAE Abayas)'}</button>
            <button disabled={!!demoBusy} onClick={()=>void removeDemo()} className="flex items-center gap-2 rounded-lg border border-[#E88F80]/50 px-4 py-3 text-[11px] font-bold text-[#E88F80] transition hover:bg-[#3A1B17] disabled:opacity-50"><Trash2 size={15}/>{demoBusy==='clear'?'Suppression…':'Supprimer les exemples'}</button>
          </div>
        </div>
      </div>

      {/* Quick add form */}
      <form onSubmit={submit} className="mb-5 rounded-xl border border-[#2A2A2A] bg-[#161616] p-4 sm:p-5">
        <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#D4AF37]">Nouvelle catégorie</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label><span className={label}>Nom français *</span><input required className="admin-input" value={nameFr} placeholder="Abayas Broderie Dorée" onChange={(e)=>{setNameFr(e.target.value); if(!slugTouched) setSlug(slugify(e.target.value));}} /></label>
          <label><span className={label}>الاسم بالعربية *</span><input required dir="rtl" className="admin-input" value={nameAr} placeholder="عبايات بتطريز ذهبي" onChange={(e)=>setNameAr(e.target.value)} /></label>
          <label><span className={label}>Slug (URL) *</span><input required className="admin-input" value={slug} placeholder="abayas-broderie-doree" onChange={(e)=>{setSlugTouched(true); setSlug(slugify(e.target.value));}} /></label>
          <label><span className={label}>Ordre d’affichage</span><input inputMode="numeric" className="admin-input" value={sortOrder} onChange={(e)=>setSortOrder(e.target.value)} /></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-[11px] font-semibold text-[#FAF8F5]"><input type="checkbox" checked={active} onChange={(e)=>setActive(e.target.checked)} className="accent-[#D4AF37]" />Catégorie active (visible en boutique)</label>
          <button disabled={saving} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Plus size={14}/>{saving?'Ajout…':'Ajouter la catégorie'}</button>
        </div>
      </form>

      {/* List / table */}
      <div className="admin-panel overflow-x-auto">
        <table className="admin-table min-w-[760px]">
          <thead><tr><th>Catégorie</th><th>Slug</th><th>Ordre</th><th>Produits</th><th>Active</th><th>Actions</th></tr></thead>
          <tbody>
            {categories.length===0 ? (
              <tr><td colSpan={6} className="py-14 text-center text-[12px] text-[#9A948A]">Aucune catégorie pour le moment. Ajoutez-en une ci-dessus ou remplissez la boutique avec les exemples UAE.</td></tr>
            ) : categories.map((c) => {
              const count = products.filter((p) => p.category_id === c.id).length;
              return <tr key={c.id}>
                <td><span className="font-semibold text-[#FAF8F5]">{c.name_fr}</span><span dir="rtl" className="ms-2 text-[10px] text-[#9A948A]">{c.name_ar}</span></td>
                <td><code className="rounded bg-[#1C1C1C] px-1.5 py-0.5 text-[10px] text-[#D4AF37]">{c.slug}</code></td>
                <td><Num>{c.sort_order ?? 0}</Num></td>
                <td><Num>{count}</Num></td>
                <td>
                  <button onClick={()=>void toggleActive(c)} aria-pressed={c.is_active} title={c.is_active?'Désactiver':'Activer'} className={`relative inline-block h-6 w-11 rounded-full transition ${c.is_active?'bg-[#D4AF37]':'bg-[#3A3A3A]'}`}>
                    <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${c.is_active?'end-1':'start-1'}`}/>
                  </button>
                </td>
                <td className="whitespace-nowrap">
                  <button onClick={()=>setEditing(c)} title="Modifier" className="rounded-lg border border-[#2E2E2E] p-2 text-[#FAF8F5] hover:bg-[#1C1C1C]"><Pencil size={14}/></button>{' '}
                  <button onClick={()=>void remove(c)} title="Supprimer" className="rounded-lg border border-[#2E2E2E] p-2 text-[#E88F80] hover:bg-[#3A1B17]"><Trash2 size={14}/></button>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>
    {editing && <CategoryEditor category={editing} supabase={supabase} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null); void onRefresh(); flash('Catégorie mise à jour.');}} />}
  </>;
}

function CategoryEditor({ category, supabase, onClose, onSaved }: { category: Category; supabase: ReturnType<typeof createSupabaseBrowserClient>; onClose: ()=>void; onSaved: ()=>void }) {
  const label = 'mb-1.5 block text-[10px] font-semibold text-[#9A948A]';
  const [nameFr, setNameFr] = useState(category.name_fr);
  const [nameAr, setNameAr] = useState(category.name_ar);
  const [slug, setSlug] = useState(category.slug);
  const [sortOrder, setSortOrder] = useState(String(category.sort_order ?? 0));
  const [active, setActive] = useState(category.is_active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || busy) return;
    if (!nameFr.trim() || !nameAr.trim() || !slug.trim()) return;
    setBusy(true); setError('');
    const { error: err } = await supabase.from('categories').update({
      name_fr: nameFr.trim(), name_ar: nameAr.trim(), slug: slug.trim(),
      sort_order: Number(sortOrder) || 0, is_active: active,
    }).eq('id', category.id);
    setBusy(false);
    if (err) { setError(err.message.includes('categories_slug_key') ? 'Ce slug existe déjà.' : err.message); return; }
    onSaved();
  };

  return <div className="admin-modal-backdrop" onMouseDown={(e)=>e.currentTarget===e.target&&!busy&&onClose()}>
    <form onSubmit={save} className="admin-modal">
      <div className="flex items-center justify-between border-b border-[#2A2A2A] px-5 py-4">
        <div><h2 className="font-serif text-[22px]">Modifier la catégorie</h2><p className="mt-1 text-[10px] text-[#9A948A]">{category.slug}</p></div>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-full p-2 hover:bg-[#1C1C1C]"><X size={17}/></button>
      </div>
      <div className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className={label}>Nom français *</span><input required className="admin-input" value={nameFr} onChange={(e)=>setNameFr(e.target.value)} /></label>
          <label><span className={label}>الاسم بالعربية *</span><input required dir="rtl" className="admin-input" value={nameAr} onChange={(e)=>setNameAr(e.target.value)} /></label>
          <label><span className={label}>Slug (URL) *</span><input required className="admin-input" value={slug} onChange={(e)=>setSlug(slugify(e.target.value))} /></label>
          <label><span className={label}>Ordre d’affichage</span><input inputMode="numeric" className="admin-input" value={sortOrder} onChange={(e)=>setSortOrder(e.target.value)} /></label>
        </div>
        <label className="flex items-center gap-2 text-[11px] font-semibold"><input type="checkbox" checked={active} onChange={(e)=>setActive(e.target.checked)} className="accent-[#D4AF37]" />Catégorie active (visible en boutique)</label>
        {error && <p className="rounded-lg border border-[#5C2A22] bg-[#3A1B17] px-3 py-2 text-[11px] text-[#E88F80]">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-[#2A2A2A] px-5 py-4">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-[#2E2E2E] px-4 py-2.5 text-[11px] font-semibold">Annuler</button>
        <button disabled={busy} className="flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50"><Check size={14}/>{busy?'Enregistrement…':'Enregistrer'}</button>
      </div>
    </form>
  </div>;
}
