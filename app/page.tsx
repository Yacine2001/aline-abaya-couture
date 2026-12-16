'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { trackAddToCart, trackInitiateCheckout, trackPurchase, trackViewContent } from '@/lib/pixels';
import {
  ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronLeft,
  ChevronRight, Heart, Menu, MessageCircle, Minus, Phone, Plus, Search,
  ShieldCheck, ShoppingBag, SlidersHorizontal, Star, Store, Truck, X,
} from 'lucide-react';

type Lang = 'fr' | 'ar';
type Variant = { id: string; name: string; nameAr: string; hex: string; images: string[] };
type Product = {
  id: string; title: string; titleAr: string; description: string; descriptionAr: string;
  price: number; oldPrice?: number; category: string; sizes: string[]; rating: number;
  reviews: number; variants: Variant[]; inStock: boolean;
};
type CartLine = { productId: string; variantId: string; size: string; qty: number };
type Category = { id: string; slug: string; fr: string; ar: string };
type Desk = { center_id: string; name_fr: string; name_ar: string; commune_name: string; address?: string };
type Commune = { name: string; has_stop_desk: boolean; is_deliverable: boolean };
type Rate = { id: number; code: string; fr: string; ar: string; home: number; desk: number; active: boolean; stopdesks: Desk[]; communes: Commune[] };
type CourierSettings = { free_shipping_threshold_dzd: number | null };
type BannerRow = { id: string; image: string; title: string; titleAr: string; sub: string; subAr: string; slug: string };
type OrderLine = { product_id: string; title_fr: string; title_ar: string; quantity: number; unit_price_dzd: number; size: string; color_fr: string; color_ar: string };
type Review = { id: string; product_id: string; author_name: string; rating: number; comment: string; created_at: string };

const WHATSAPP_NUMBER = '213793496976';
const WHATSAPP_DISPLAY = '0793496976';

const copy = {
  fr: {
    announcement: 'Vente de chic abaya made in UAE 🇦🇪 | Soyez les bienvenues | Livraison disponible 58 wilayas | 📞 0793496976',
    search: 'Rechercher une pièce…', categories: 'Explorer par catégorie', colors: 'Couleurs',
    filterByColor: 'Couleur', allColors: 'Toutes', collection: 'La sélection du moment',
    edit: 'Des pièces pensées pour vous accompagner, chaque jour.', seeAll: 'Voir toute la collection',
    available: 'Disponible', addFavorite: 'Ajouter aux favoris', removeFavorite: 'Retirer des favoris',
    select: 'Choisir', reviews: 'avis vérifiés', details: 'Le détail qui change tout',
    composition: 'Une belle pièce, sélectionnée avec soin. Livraison avec paiement à la réception, partout en Algérie.',
    size: 'Choisir votre taille', color: 'Couleur', order: 'Commande & livraison',
    fullName: 'Nom et prénom', phone: 'Téléphone mobile', wilaya: 'Wilaya', commune: 'Commune',
    home: 'À domicile', desk: 'Stop desk', shipping: 'Livraison', subtotal: 'Sous-total',
    homeCard: 'Livraison à domicile', deskCard: 'Stop Desk (Bureau)', address: 'Adresse précise',
    chooseDesk: 'Choisir un bureau…', freeShip: 'Livraison gratuite', noDesk: 'Aucun bureau',
    bureau: 'Bureau / Stop Desk', deskPickup: 'Retrait au bureau',
    chooseCommune: 'Choisir une commune…',
    total: 'Total à payer', deliveryInfo: 'Paiement à la livraison · Confirmation par téléphone',
    placeOrder: 'Commander maintenant', viaWhatsApp: 'Commander via WhatsApp',
    addToCart: 'Ajouter au panier',
    orderOk: 'Votre commande a bien été enregistrée. Notre équipe vous appellera pour la confirmer.',
    phoneError: 'Entrez un numéro algérien valide (05, 06 ou 07, 10 chiffres).',
    required: 'Veuillez remplir tous les champs.', cart: 'Mon panier',
    emptyCart: 'Votre panier est encore vide.', continue: 'Continuer mes achats',
    checkout: 'Valider ma commande', favorites: 'Mes favoris', shop: 'Boutique', basket: 'Panier',
    favoriteEmpty: 'Vos coups de cœur apparaîtront ici.', close: 'Fermer',
    delivery: 'Livraison disponible dans les 58 wilayas', heroNote: 'Paiement sécurisé à la livraison',
    chooseProduct: 'Voir le produit', noResults: 'Aucune pièce trouvée. Essayez une autre recherche.',
    detailBack: 'Retour à la boutique', collectionName: 'Collection Aline Abaya',
    quantity: 'Quantité', remove: 'Retirer', cod: 'Paiement à la livraison',
    welcome: 'CHIC ABAYA · MADE IN UAE 🇦🇪', badge: 'NOUVEAU', titleForm: 'On vous livre ?',
    orderTrust: 'Simple, rapide et sans paiement en ligne.', stopDesk: 'Stop desk',
    french: 'Français', arabic: 'العربية', searchResults: 'Résultats de recherche',
    allProducts: 'Tous les modèles', contact: 'Contact',
    reviewsTitle: 'Avis clientes', reviewName: 'Votre nom', reviewText: 'Votre avis sur cette pièce…',
    reviewSubmit: 'Publier l’avis', reviewEmpty: 'Soyez la première à donner votre avis sur cette pièce.',
    reviewThx: 'Merci ! Votre avis a été publié.', ratingLabel: 'Votre note',
    callUs: 'Appelez-nous', whatsapp: 'WhatsApp', heroSideTop: 'Chic abaya',
    heroSideBottom: 'Livraison 58 wilayas · Paiement à la livraison',
  },
  ar: {
    announcement: 'بيع العبايات الشيك المصنوعة في الإمارات 🇦🇪 | أهلاً وسهلاً بكم | التوصيل متوفر في 58 ولاية | 📞 0793496976',
    search: 'ابحثي عن قطعة…', categories: 'تسوقي حسب الفئة', colors: 'الألوان',
    filterByColor: 'تصفية حسب اللون', allColors: 'الكل', collection: 'اختياراتنا لهذا الأسبوع',
    edit: 'قطع مختارة لترافقكِ في كل يوم.', seeAll: 'عرض المجموعة كاملة', available: 'متوفر',
    addFavorite: 'أضيفي للمفضلة', removeFavorite: 'إزالة من المفضلة', select: 'اختاري',
    reviews: 'تقييمات موثقة', details: 'تفاصيل تصنع الفرق',
    composition: 'قطعة أنيقة مختارة بعناية. الدفع عند الاستلام والتوصيل إلى جميع أنحاء الجزائر.',
    size: 'اختاري المقاس', color: 'اللون', order: 'الطلب والتوصيل', fullName: 'الاسم واللقب',
    phone: 'رقم الهاتف', wilaya: 'الولاية', commune: 'البلدية', home: 'إلى المنزل',
    desk: 'مكتب التوصيل', shipping: 'التوصيل', subtotal: 'المجموع الفرعي',
    homeCard: 'توصيل للمنزل', deskCard: 'مكتب التوصيل', address: 'العنوان الكامل',
    chooseDesk: 'اختر المكتب…', freeShip: 'التوصيل مجاني', noDesk: 'لا يوجد مكتب',
    bureau: 'المكتب / مكتب التوصيل', deskPickup: 'الاستلام من المكتب',
    chooseCommune: 'اختر البلدية…',
    total: 'المجموع للدفع', deliveryInfo: 'الدفع عند الاستلام · تأكيد عبر الهاتف',
    placeOrder: 'أكدي الطلب الآن', viaWhatsApp: 'الطلب عبر واتساب', addToCart: 'أضيفي إلى السلة',
    orderOk: 'تم تسجيل طلبك بنجاح. سيتصل بك فريقنا لتأكيده.',
    phoneError: 'أدخلي رقمًا جزائريًا صحيحًا (05 أو 06 أو 07، 10 أرقام).',
    required: 'يرجى ملء جميع الخانات.', cart: 'سلة التسوق', emptyCart: 'سلتك فارغة حاليًا.',
    continue: 'مواصلة التسوق', checkout: 'إتمام الطلب', favorites: 'المفضلة', shop: 'المتجر',
    basket: 'السلة', favoriteEmpty: 'ستظهر اختياراتك المفضلة هنا.', close: 'إغلاق',
    delivery: 'التوصيل متوفر في 58 ولاية', heroNote: 'الدفع عند الاستلام بأمان',
    chooseProduct: 'اكتشفي المنتج', noResults: 'لم نعثر على قطع. جربي بحثًا آخر.',
    detailBack: 'العودة إلى المتجر', collectionName: 'مجموعة ألين عبايا', quantity: 'الكمية',
    remove: 'حذف', cod: 'الدفع عند الاستلام', welcome: 'عبايات شيك · صنع في الإمارات 🇦🇪',
    badge: 'جديد', titleForm: 'نوصّله إليكِ؟', orderTrust: 'بسهولة وسرعة، من دون دفع إلكتروني.',
    stopDesk: 'مكتب التوصيل', french: 'Français', arabic: 'العربية',
    searchResults: 'نتائج البحث', allProducts: 'كل القطع', contact: 'اتصلي بنا',
    reviewsTitle: 'آراء الزبونات', reviewName: 'اسمكِ', reviewText: 'مراجعتكِ لهذه القطعة…',
    reviewSubmit: 'نشر المراجعة', reviewEmpty: 'كوني أول من يترك تقييمًا لهذه القطعة.',
    reviewThx: 'شكرًا! تم نشر تقييمك.', ratingLabel: 'تقييمك',
    callUs: 'اتصلي بنا', whatsapp: 'واتساب', heroSideTop: 'عبايات شيك',
    heroSideBottom: 'توصيل 58 ولاية · الدفع عند الاستلام',
  },
} as const;
type Copy = { [K in keyof typeof copy.fr]: string };

/* ——— Strict LTR isolation for EVERY price, number, currency and discount badge ——— */
function Price({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className={`price ${className ?? ''}`}>
      {children}
    </span>
  );
}

function formatDzd(value: number, lang: Lang = 'fr') {
  const amount = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value);
  return lang === 'ar' ? `${amount} دج` : `${amount} DA`;
}
function percentOff(product: Product) {
  if (!product.oldPrice) return 0;
  return Math.round((1 - product.price / product.oldPrice) * 100);
}
function activeVariant(product: Product, selected?: string) {
  return product.variants.find((variant) => variant.id === selected) ?? product.variants[0];
}
function normalize(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
/* banners.link_url may be '#catalogue', '/vetements' or a full URL — reduce it to a category slug */
function deriveSlug(linkUrl: unknown) {
  const raw = String(linkUrl ?? '').trim();
  if (!raw) return 'all';
  if (raw.startsWith('#')) return raw.slice(1) || 'all';
  if (raw.startsWith('/')) return raw.slice(1).split(/[/?#]/)[0] || 'all';
  try { return new URL(raw).pathname.replace(/^\//, '').split('/')[0] || 'all'; } catch { return 'all'; }
}

/* Fixed luxury colour filter bar — Émeraude, Rubis, Marron, Rose, Argent, Turquoise, Noir */
const COLOR_FILTERS = [
  { id: 'emeraude', fr: 'Émeraude', ar: 'زمردي', hex: '#0F6B4F' },
  { id: 'rubis', fr: 'Rubis', ar: 'ياقوتي', hex: '#9B1B30' },
  { id: 'marron', fr: 'Marron', ar: 'بني', hex: '#6B4A2E' },
  { id: 'rose', fr: 'Rose', ar: 'وردي', hex: '#E39AA8' },
  { id: 'argent', fr: 'Argent', ar: 'فضي', hex: '#C7CBD1' },
  { id: 'turquoise', fr: 'Turquoise', ar: 'فيروزي', hex: '#2FB6B6' },
  { id: 'noir', fr: 'Noir', ar: 'أسود', hex: '#0B0B0B' },
] as const;
type ColorFilterId = (typeof COLOR_FILTERS)[number]['id'];

function variantMatchesColor(variant: Variant, filterId: ColorFilterId) {
  const filter = COLOR_FILTERS.find((c) => c.id === filterId)!;
  const haystack = normalize(`${variant.name} ${variant.nameAr}`);
  return haystack.includes(normalize(filter.fr)) || haystack.includes(normalize(filter.ar));
}

/* Slide 1 — vertical 9:16 hero banner, synced with dynamic Supabase banners */
const LOCAL_HERO = {
  id: 'aline-hero-vertical',
  image: '/hero/aline-hero-vertical.jpg',
  title: 'La couture abaya,\ndirectement des Émirats.',
  titleAr: 'أناقة العباية الإماراتية،\nتصلك إلى بابك.',
  sub: '',
  subAr: '',
  eyebrow: 'ALINE ABAYA COUTURE',
  category: 'all',
};

function localReviews(productId: string): Review[] {
  try {
    const raw = window.localStorage.getItem(`aline-reviews:${productId}`);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as Review[]) : [];
  } catch { return []; }
}

function CodForm({ subtotal, lang, t, items, rates, settings, compact = false }: { subtotal: number; lang: Lang; t: Copy; items: OrderLine[]; rates: Rate[]; settings: CourierSettings | null; compact?: boolean }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const activeRates = rates.filter((item) => item.active);
  const [wilayaId, setWilayaId] = useState('16');
  const [commune, setCommune] = useState('');
  const [address, setAddress] = useState('');
  const [deliveryType, setDeliveryType] = useState<'home' | 'stopdesk'>('home');
  const [stopdeskId, setStopdeskId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [orderNumber, setOrderNumber] = useState<number | null>(null);
  const activeWilaya = activeRates.find((item) => String(item.id) === wilayaId) ?? activeRates[0];
  const desks = activeWilaya?.stopdesks ?? [];
  const deskAvailable = desks.length > 0;
  const communes = useMemo(() => [...(activeWilaya?.communes ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'fr')), [activeWilaya]);
  const selectedDesk = desks.find((d) => d.center_id === stopdeskId) ?? null;
  const freeShipping = settings?.free_shipping_threshold_dzd != null && subtotal >= settings.free_shipping_threshold_dzd;
  const shipping = freeShipping ? 0 : (activeWilaya ? (deliveryType === 'home' ? activeWilaya.home : activeWilaya.desk) : 0);
  const field = 'w-full rounded-xl border border-[#2E2E2E] bg-[#0F0F0F] px-3.5 py-3 text-[13px] text-[#FAF8F5] placeholder:text-[#6E6A63] transition focus:border-[#D4AF37]';
  const submit = async (whatsapp: boolean) => {
    setError('');
    if (!name.trim() || !phone.trim()) { setError(t.required); return; }
    const normalized = phone.replace(/[\s.-]/g, '');
    if (!/^0[567]\d{8}$/.test(normalized)) { setError(t.phoneError); return; }
    if (!activeWilaya) { setError(lang === 'ar' ? 'لا توجد ولاية مفعّلة للتوصيل حاليًا.' : 'Aucun tarif de livraison actif. Contactez la boutique.'); return; }
    if (deliveryType === 'home' && (!commune.trim() || !address.trim())) { setError(t.required); return; }
    if (deliveryType === 'stopdesk' && !selectedDesk) { setError(t.required); return; }
    const client = createSupabaseBrowserClient();
    if (!client) { setError(lang === 'ar' ? 'إعدادات المتجر غير مكتملة.' : 'Configuration Supabase manquante.'); return; }
    const popup = whatsapp ? window.open('', '_blank') : null;
    setBusy(true);
    const { data, error: insertError } = await client.rpc('create_public_order', {
      p_customer_name: name.trim(),
      p_phone: normalized,
      p_wilaya_id: Number(activeWilaya.id),
      p_delivery_type: deliveryType,
      p_commune: deliveryType === 'home' ? commune.trim() : (selectedDesk?.commune_name ?? commune.trim()),
      p_address: deliveryType === 'home' ? address.trim() : null,
      p_stopdesk_id: deliveryType === 'stopdesk' ? stopdeskId : null,
      p_stopdesk_name: deliveryType === 'stopdesk' ? (lang === 'ar' ? selectedDesk!.name_ar : selectedDesk!.name_fr) : null,
      p_items: items,
      p_notes: '',
    });
    setBusy(false);
    const result = (insertError ? null : data) as { order_number?: number | string } | null;
    const generatedOrderNumber = result?.order_number != null ? Number(result.order_number) : NaN;
    if (insertError || !Number.isFinite(generatedOrderNumber)) {
      popup?.close(); setError(insertError?.message ?? (lang === 'ar' ? 'تعذر تسجيل الطلب.' : 'Impossible d’enregistrer la commande.')); return;
    }
    if (whatsapp) {
      const itemLines = items.map((item) => `${item.quantity} × ${lang === 'ar' ? item.title_ar : item.title_fr} · ${formatDzd(item.unit_price_dzd)}`).join('\n');
      const place = deliveryType === 'home'
        ? `${commune} · ${address}`
        : `${lang === 'ar' ? (selectedDesk?.name_ar ?? '') : (selectedDesk?.name_fr ?? '')} · ${selectedDesk?.commune_name ?? ''}`;
      const text = `Commande #${generatedOrderNumber}\n${itemLines}\n${t.fullName}: ${name}\n${t.phone}: ${normalized}\n${t.wilaya}: ${lang === 'ar' ? activeWilaya.ar : activeWilaya.fr}, ${place}\n${deliveryType === 'home' ? t.homeCard : t.deskCard}\n${t.total}: ${formatDzd(subtotal + shipping, lang)}`;
      if (popup) popup.location.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
    }
    setOrderNumber(generatedOrderNumber);
    trackPurchase({
      order_number: generatedOrderNumber,
      items: items.map((i) => ({ id: i.product_id, name: lang === 'ar' ? i.title_ar : i.title_fr, price_dzd: i.unit_price_dzd, quantity: i.quantity })),
      total_dzd: subtotal + shipping,
    });
  };
  return <>
    <div className={compact ? 'space-y-3' : 'space-y-3.5'}>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.fullName}</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder={t.fullName} autoComplete="name" /></label>
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.phone}</span><input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="05 / 06 / 07 XX XX XX" inputMode="tel" autoComplete="tel" /></label>
        <label className="block sm:col-span-2"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.wilaya}</span><span className="relative block"><select className={`${field} appearance-none`} value={String(activeWilaya?.id ?? '')} onChange={(e) => { const next = e.target.value; setWilayaId(next); setStopdeskId(''); const nextRate = activeRates.find((w) => String(w.id) === next); if (!nextRate || nextRate.stopdesks.length === 0) { setDeliveryType('home'); setCommune(''); } }}>{activeRates.map((w) => <option key={w.id} value={w.id}>{w.code.padStart(2, '0')} — {lang === 'ar' ? w.ar : w.fr}</option>)}</select><ChevronDown size={15} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[#9A948A]" /></span></label>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button type="button" onClick={() => setDeliveryType('home')} className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-start transition ${deliveryType === 'home' ? 'border-[#D4AF37] bg-[#D4AF37]/10' : 'border-[#2E2E2E] bg-[#0F0F0F] hover:border-[#D4AF37]/40'}`}>
          <span className="flex items-center gap-2.5"><Truck size={17} className={deliveryType === 'home' ? 'text-[#D4AF37]' : 'text-[#9A948A]'} /><span><span className="block text-[12px] font-semibold text-[#FAF8F5]">{t.homeCard}</span><span className="mt-0.5 block text-[10px] text-[#9A948A]">{t.cod}</span></span></span>
          <Price className={`shrink-0 text-[13px] font-bold ${freeShipping ? 'text-[#6FD39A]' : 'text-[#D4AF37]'}`}>{formatDzd(freeShipping ? 0 : (activeWilaya?.home ?? 0), lang)}</Price>
        </button>
        <button type="button" disabled={!deskAvailable} onClick={() => { if (!deskAvailable) return; setDeliveryType('stopdesk'); setStopdeskId(''); setCommune(''); }} className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-start transition ${!deskAvailable ? 'cursor-not-allowed border-[#2E2E2E] bg-[#0F0F0F] opacity-55' : deliveryType === 'stopdesk' ? 'border-[#D4AF37] bg-[#D4AF37]/10' : 'border-[#2E2E2E] bg-[#0F0F0F] hover:border-[#D4AF37]/40'}`}>
          <span className="flex items-center gap-2.5"><ShoppingBag size={17} className={deliveryType === 'stopdesk' && deskAvailable ? 'text-[#D4AF37]' : 'text-[#9A948A]'} /><span><span className={`block text-[12px] font-semibold ${deskAvailable ? 'text-[#FAF8F5]' : 'text-[#6E6A63]'}`}>{t.deskCard}</span><span className="mt-0.5 block text-[10px] text-[#9A948A]">{deskAvailable ? t.deskPickup : t.noDesk}</span></span></span>
          {deskAvailable ? <Price className={`shrink-0 text-[13px] font-bold ${freeShipping ? 'text-[#6FD39A]' : 'text-[#D4AF37]'}`}>{formatDzd(freeShipping ? 0 : (activeWilaya?.desk ?? 0), lang)}</Price> : null}
        </button>
      </div>
      {deliveryType === 'home' ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.commune}</span>{communes.length > 0 ? <span className="relative block"><select className={`${field} appearance-none`} value={communes.some((c) => c.name === commune) ? commune : ''} onChange={(e) => setCommune(e.target.value)}><option value="">{t.chooseCommune}</option>{communes.map((c) => <option key={c.name} value={c.name}>{c.name}{c.has_stop_desk ? ' · Stop Desk' : ''}</option>)}</select><ChevronDown size={15} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[#9A948A]" /></span> : <input className={field} value={commune} onChange={(e) => setCommune(e.target.value)} placeholder={t.commune} autoComplete="address-level2" />}</label>
          <label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.address} *</span><input className={field} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t.address} autoComplete="street-address" /></label>
        </div>
      ) : (
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-[#9A948A]">{t.bureau} *</span><span className="relative block"><select className={`${field} appearance-none`} value={stopdeskId} onChange={(e) => { setStopdeskId(e.target.value); const d = desks.find((x) => x.center_id === e.target.value); setCommune(d?.commune_name ?? ''); }}><option value="">{t.chooseDesk}</option>{desks.map((d) => <option key={d.center_id} value={d.center_id}>{lang === 'ar' ? d.name_ar : d.name_fr} · {d.commune_name}{d.address ? ` · ${d.address}` : ''}</option>)}</select><ChevronDown size={15} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-[#9A948A]" /></span></label>
      )}
      <div className="rounded-xl border border-[#2A2A2A] bg-[#161616] px-4 py-3.5 text-[12px]">
        <div className="flex items-center justify-between py-1 text-[#9A948A]"><span>{t.subtotal}</span><Price className="font-bold text-[#FAF8F5]">{formatDzd(subtotal, lang)}</Price></div>
        <div className="flex items-center justify-between py-1 text-[#9A948A]"><span>{t.shipping} · {activeWilaya ? (lang === 'ar' ? activeWilaya.ar : activeWilaya.fr) : '—'}</span><Price className="font-bold text-[#FAF8F5]">{freeShipping ? `${formatDzd(0, lang)} (${t.freeShip})` : formatDzd(shipping, lang)}</Price></div>
        <div className="mt-2 flex items-center justify-between border-t border-[#2E2E2E] pt-3 text-[13px] font-bold text-[#FAF8F5]"><span>{t.total}</span><Price className="text-[15px] text-[#D4AF37]">{formatDzd(subtotal + shipping, lang)}</Price></div>
      </div>
      <p className="flex items-center gap-1.5 text-[10px] text-[#9A948A]"><ShieldCheck size={13} className="text-[#D4AF37]" />{t.deliveryInfo}</p>
      {error && <p role="alert" className="rounded-lg border border-[#5B2B24] bg-[#2A1512] px-3 py-2 text-[11px] text-[#E88F80]">{error}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="button" disabled={busy} onClick={() => void submit(false)} className="rounded-xl bg-[#D4AF37] px-4 py-3.5 text-[12px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454] disabled:opacity-50">{busy ? (lang === 'ar' ? 'جارٍ إرسال الطلب…' : 'Envoi…') : t.placeOrder}</button>
        <a
          href={`https://wa.me/${WHATSAPP_NUMBER}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/50 bg-transparent px-4 py-3.5 text-[12px] font-bold text-[#D4AF37] transition hover:bg-[#D4AF37]/10"
          onClick={(e) => { e.preventDefault(); void submit(true); }}
        ><MessageCircle size={15} />{t.viaWhatsApp}</a>
      </div>
    </div>
    {orderNumber !== null && createPortal(<div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="order-confirm-title"><div className="w-full max-w-[390px] rounded-[22px] border border-[#D4AF37]/30 bg-[#161616] p-7 text-center shadow-2xl"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#D4AF37]/15 text-[#D4AF37]"><Check size={26}/></span><h2 id="order-confirm-title" className="mt-4 font-serif text-[25px] text-[#FAF8F5]">{lang === 'ar' ? 'تم تسجيل طلبك' : 'Commande enregistrée'}</h2><p className="mt-2 text-[12px] leading-5 text-[#9A948A]">{t.orderOk}</p><div className="my-5 rounded-xl border border-[#2E2E2E] bg-[#0F0F0F] px-4 py-3"><span className="text-[9px] font-bold uppercase tracking-[.15em] text-[#D4AF37]">{lang === 'ar' ? 'رقم الطلب' : 'Numéro de commande'}</span><Price className="mt-1 block text-[24px] font-bold text-[#FAF8F5]">#{orderNumber}</Price></div><button onClick={()=>setOrderNumber(null)} className="w-full rounded-xl bg-[#D4AF37] py-3 text-[12px] font-bold text-[#0B0B0B]">{lang === 'ar' ? 'متابعة التسوق' : 'Continuer mes achats'}</button></div></div>, document.body)}
  </>;
}

function ReviewSection({ productId, lang, t }: { productId: string; lang: Lang; t: Copy }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [author, setAuthor] = useState('');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let serverRows: Review[] = [];
      const client = createSupabaseBrowserClient();
      if (client) {
        const { data, error } = await client
          .from('product_reviews')
          .select('id,product_id,customer_name,rating,comment,created_at')
          .eq('product_id', productId)
          .eq('is_approved', true)
          .order('created_at', { ascending: false });
        if (!error && data) serverRows = (data as Array<Omit<Review, 'author_name'> & { customer_name: string }>).map((row) => ({ ...row, author_name: row.customer_name }));
      }
      if (cancelled) return;
      const localRows = localReviews(productId);
      const seen = new Set(serverRows.map((row) => row.id));
      setReviews([...serverRows, ...localRows.filter((row) => !seen.has(row.id))]);
    };
    void load();
    return () => { cancelled = true; };
  }, [productId]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!author.trim() || !comment.trim() || busy) return;
    setBusy(true);
    const payload = { product_id: productId, customer_name: author.trim(), rating, comment: comment.trim() };
    let saved: Review | null = null;
    const client = createSupabaseBrowserClient();
    if (client) {
      const { data, error } = await client.from('product_reviews').insert(payload).select('id,product_id,customer_name,rating,comment,created_at').single();
      if (!error && data) {
        const row = data as Omit<Review, 'author_name'> & { customer_name: string };
        saved = { ...row, author_name: row.customer_name };
      }
    }
    if (!saved) {
      saved = { id: `local-${Date.now()}`, product_id: productId, author_name: author.trim(), rating, comment: comment.trim(), created_at: new Date().toISOString() };
      try {
        const existing = localReviews(productId);
        window.localStorage.setItem(`aline-reviews:${productId}`, JSON.stringify([saved, ...existing]));
      } catch { /* storage unavailable */ }
    }
    setReviews((current) => [saved!, ...current]);
    setAuthor(''); setComment(''); setRating(5); setBusy(false);
    setNotice(t.reviewThx);
    window.setTimeout(() => setNotice(''), 3200);
  };
  const average = reviews.length ? reviews.reduce((sum, row) => sum + Number(row.rating), 0) / reviews.length : 0;
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="font-serif text-[19px] text-[#FAF8F5]">{t.reviewsTitle}</h3>
        <span className="flex items-center gap-1.5 text-[10px] text-[#9A948A]">
          <Star size={12} fill="#D4AF37" stroke="#D4AF37" />
          <Price className="font-bold text-[#FAF8F5]">{average.toFixed(1)}</Price>
          <span>·</span>
          <Price>{reviews.length}</Price> <span>{t.reviews}</span>
        </span>
      </div>
      {notice && <p className="mt-3 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-2 text-[11px] text-[#D4AF37]">{notice}</p>}
      <div className="mt-3 space-y-3">
        {reviews.length === 0 && <p className="rounded-xl border border-[#2A2A2A] bg-[#0F0F0F] p-4 text-[11px] leading-5 text-[#9A948A]">{t.reviewEmpty}</p>}
        {reviews.map((row) => (
          <div key={row.id} className="rounded-xl border border-[#2A2A2A] bg-[#0F0F0F] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#FAF8F5]">{row.author_name}</span>
              <span className="flex gap-0.5">{[1, 2, 3, 4, 5].map((star) => <Star key={star} size={11} fill={star <= Number(row.rating) ? '#D4AF37' : 'none'} stroke={star <= Number(row.rating) ? '#D4AF37' : '#5A564F'} />)}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-[#C9C4BB]">{row.comment}</p>
            <Price className="mt-2 block text-[9px] text-[#6E6A63]">{new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(row.created_at))}</Price>
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="mt-4 rounded-xl border border-[#2A2A2A] bg-[#0F0F0F] p-4">
        <p className="text-[11px] font-semibold text-[#D4AF37]">{t.ratingLabel}</p>
        <div className="mt-2 flex gap-1.5">
          {[1, 2, 3, 4, 5].map((star) => (
            <button key={star} type="button" onClick={() => setRating(star)} aria-label={`${star}`}>
              <Star size={20} fill={star <= rating ? '#D4AF37' : 'none'} stroke={star <= rating ? '#D4AF37' : '#5A564F'} />
            </button>
          ))}
        </div>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder={t.reviewName} className="mt-3 w-full rounded-lg border border-[#2E2E2E] bg-[#161616] px-3 py-2.5 text-[12px] text-[#FAF8F5] placeholder:text-[#6E6A63]" />
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder={t.reviewText} className="mt-2 w-full resize-y rounded-lg border border-[#2E2E2E] bg-[#161616] px-3 py-2.5 text-[12px] text-[#FAF8F5] placeholder:text-[#6E6A63]" />
        <button disabled={busy} className="mt-3 w-full rounded-lg bg-[#D4AF37] py-2.5 text-[11px] font-bold text-[#0B0B0B] disabled:opacity-50">{busy ? '…' : t.reviewSubmit}</button>
      </form>
    </div>
  );
}

function ProductCard({ product, index, lang, t, favorite, onToggleFavorite, selectedVariantId, onSelectVariant, onOpen }: {
  product: Product; index: number; lang: Lang; t: Copy; favorite: boolean;
  onToggleFavorite: (id: string) => void; selectedVariantId?: string;
  onSelectVariant: (productId: string, variantId: string) => void; onOpen: (product: Product) => void;
}) {
  const rtl = lang === 'ar';
  const variant = activeVariant(product, selectedVariantId);
  const images = variant.images.filter(Boolean);
  const [imageIndex, setImageIndex] = useState(0);
  const touchX = useRef<number | null>(null);
  useEffect(() => { setImageIndex(0); }, [variant.id]);
  const safeIndex = images.length ? imageIndex % images.length : 0;
  const go = (delta: number) => {
    if (images.length < 2) return;
    setImageIndex((current) => (current + delta + images.length) % images.length);
  };
  const off = percentOff(product);
  return (
    <article className="group min-w-0 animate-in" style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}>
      <div className="relative overflow-hidden rounded-xl border border-[#242424] bg-[#161616]">
        <button
          type="button"
          onClick={() => onOpen(product)}
          aria-label={`${t.chooseProduct}: ${rtl ? product.titleAr : product.title}`}
          className="block aspect-[3/4] w-full overflow-hidden text-start"
          onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touchX.current == null) return;
            const delta = e.changedTouches[0].clientX - touchX.current;
            touchX.current = null;
            if (Math.abs(delta) > 40) { e.preventDefault(); go(delta > 0 ? -1 : 1); }
          }}
        >
          <img
            src={images[safeIndex] ?? ''}
            alt={rtl ? product.titleAr : product.title}
            className="h-full w-full object-cover object-top transition duration-700 group-hover:scale-[1.035]"
            loading={index < 4 ? 'eager' : 'lazy'}
          />
        </button>
        {off > 0 && (
          <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="price absolute start-3 top-3 rounded-full border border-[#D4AF37] bg-[#0B0B0B] px-2.5 py-1 text-[10px] font-bold tracking-wide text-[#D4AF37] shadow-[0_2px_10px_rgba(0,0,0,.5)]">
            -<Price>{off}</Price>%
          </span>
        )}
        <button type="button" onClick={() => onToggleFavorite(product.id)} aria-label={favorite ? t.removeFavorite : t.addFavorite} className={`absolute end-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-[#0B0B0B]/80 shadow-sm backdrop-blur transition hover:scale-105 ${favorite ? 'text-[#D4AF37]' : 'text-[#FAF8F5]'}`}><Heart size={17} fill={favorite ? 'currentColor' : 'none'} strokeWidth={1.8} /></button>
        {images.length > 1 && <>
          <button type="button" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous image" className="absolute start-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0B0B]/70 text-[#FAF8F5] opacity-0 transition group-hover:opacity-100"><ChevronLeft size={16} /></button>
          <button type="button" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next image" className="absolute end-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0B0B]/70 text-[#FAF8F5] opacity-0 transition group-hover:opacity-100"><ChevronRight size={16} /></button>
          <div className="absolute bottom-2.5 start-0 end-0 flex justify-center gap-1.5">
            {images.map((_, i) => <span key={i} className={`h-1 rounded-full transition-all ${i === safeIndex ? 'w-4 bg-[#D4AF37]' : 'w-1.5 bg-white/50'}`} />)}
          </div>
        </>}
        <button type="button" onClick={() => onOpen(product)} className="absolute bottom-3 end-3 flex h-9 w-9 translate-y-2 items-center justify-center rounded-full bg-[#D4AF37] text-[#0B0B0B] opacity-0 shadow-md transition group-hover:translate-y-0 group-hover:opacity-100" aria-label={t.chooseProduct}><ArrowUpRight size={17} /></button>
      </div>
      <div className="px-0.5 pt-3">
        <div className="flex items-start justify-between gap-1">
          <button type="button" onClick={() => onOpen(product)} className="truncate text-start text-[13px] font-semibold tracking-[-.02em] text-[#FAF8F5] sm:text-[14px]">{rtl ? product.titleAr : product.title}</button>
          {product.rating > 0 && <span className="mt-0.5 flex shrink-0 items-center gap-1 text-[10px] text-[#9A948A]"><Star size={11} fill="#D4AF37" stroke="#D4AF37" /><Price>{product.rating.toFixed(1)}</Price></span>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Price className="text-[12px] font-bold text-[#D4AF37] sm:text-[13px]">{formatDzd(product.price, lang)}</Price>
          {product.oldPrice && <Price className="text-[10px] text-[#6E6A63] line-through">{formatDzd(product.oldPrice, lang)}</Price>}
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {product.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onSelectVariant(product.id, v.id)}
              className={`h-[17px] w-[17px] rounded-full border-2 transition ${variant.id === v.id ? 'border-[#0B0B0B] ring-2 ring-[#D4AF37]' : 'border-[#3A3A3A] ring-1 ring-[#2E2E2E] hover:ring-[#D4AF37]/60'}`}
              style={{ backgroundColor: v.hex }}
              aria-label={rtl ? v.nameAr : v.name}
              title={rtl ? v.nameAr : v.name}
            />
          ))}
          <Price className="ms-1 text-[9px] text-[#6E6A63]">{product.variants.length}</Price>
          <span className="text-[9px] text-[#6E6A63]">{rtl ? 'ألوان' : 'couleurs'}</span>
        </div>
      </div>
    </article>
  );
}

export default function Storefront() {
  const [lang, setLang] = useState<Lang>('fr');
  const [slide, setSlide] = useState(0);
  const [category, setCategory] = useState('all');
  const [colorFilter, setColorFilter] = useState<ColorFilterId | null>(null);
  const [selectedColors, setSelectedColors] = useState<Record<string, string>>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [detailImage, setDetailImage] = useState(0);
  const [selectedSize, setSelectedSize] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState<'cart' | 'favorites' | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [courier, setCourier] = useState<CourierSettings | null>(null);
  const [banners, setBanners] = useState<BannerRow[]>([]);
  const [storeLoading, setStoreLoading] = useState(true);
  const [storeError, setStoreError] = useState('');
  const rtl = lang === 'ar';
  const t = copy[lang];
  const categoryFilters: {id:string;fr:string;ar:string}[] = [{id:'all',fr:'Tout voir',ar:'كل المنتجات'}, ...categories.map((c)=>({id:c.slug,fr:c.fr,ar:c.ar}))];

  /* Hero slider: local vertical 9:16 banner as slide 1, synced with dynamic Supabase banners */
  const slides = useMemo(() => [
    { id: LOCAL_HERO.id, image: LOCAL_HERO.image, title: LOCAL_HERO.title, titleAr: LOCAL_HERO.titleAr, sub: LOCAL_HERO.sub, subAr: LOCAL_HERO.subAr, eyebrow: LOCAL_HERO.eyebrow, category: LOCAL_HERO.category },
    ...banners.map((b) => ({ id: b.id, image: b.image, title: b.title, titleAr: b.titleAr, sub: b.sub, subAr: b.subAr, eyebrow: 'ALINE ABAYA COUTURE', category: b.slug })),
  ], [banners]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const client = createSupabaseBrowserClient();
      if (!client) { setStoreError(lang === 'ar' ? 'إعدادات Supabase غير موجودة. أضف عنوان المشروع ومفتاح anon.' : 'Configuration Supabase absente. Ajoutez NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_ANON_KEY.'); setStoreLoading(false); return; }
      const [productRes, categoryRes, bannerRes, rateRes, settingsRes] = await Promise.all([
        client.from('products').select('*').eq('in_stock', true).order('created_at', { ascending: false }),
        client.from('categories').select('id,name_fr,name_ar,slug,sort_order,is_active').eq('is_active', true).order('sort_order'),
        client.from('banners').select('id,image_url,title_fr,title_ar,subtitle_fr,subtitle_ar,link_url,is_active').eq('is_active', true),
        client.from('shipping_rates').select('*').eq('is_active', true).order('wilaya_code'),
        client.from('courier_settings').select('free_shipping_threshold_dzd').eq('id', 1).maybeSingle(),
      ]);
      if (cancelled) return;
      const failure = productRes.error || categoryRes.error || bannerRes.error || rateRes.error || settingsRes.error;
      if (failure) setStoreError(failure.message);
      setCategories((categoryRes.data ?? []).map((c:any)=>({id:c.id,slug:c.slug,fr:c.name_fr,ar:c.name_ar})));
      setProducts((productRes.data ?? []).map((row:any)=>{
        const colorSource = Array.isArray(row.color_variants) ? row.color_variants : (Array.isArray(row.colors) ? row.colors : []);
        const variants:Variant[]=colorSource.map((c:any,i:number)=>({id:String(c.hex||`${row.id}-${i}`).toLowerCase()+'-'+i,name:String(c.name_fr??'Couleur'),nameAr:String(c.name_ar??'لون'),hex:String(c.hex??'#D4AF37'),images:Array.isArray(c.images)?c.images.filter((image:any)=>typeof image==='string'):[]})).map((v:Variant)=>({...v,images:v.images.length?v.images:['']}));
        if (variants.length === 0) variants.push({id:`${row.id}-default`,name:'',nameAr:'',hex:'#D4AF37',images:['']});
        const legacyOld = row.original_price_dzd ?? row.old_price_dzd;
        return {id:row.id,title:row.title_fr,titleAr:row.title_ar,description:row.description_fr??'',descriptionAr:row.description_ar??'',price:Number(row.price_dzd),oldPrice:legacyOld==null?undefined:Number(legacyOld),category:(categoryRes.data??[]).find((c:any)=>c.id===row.category_id)?.slug??'',sizes:Array.isArray(row.sizes)?row.sizes:[],rating:0,reviews:0,variants,inStock:Boolean(row.in_stock)} as Product;
      }));
      setBanners((bannerRes.data ?? []).map((b:any)=>({id:b.id,image:b.image_url,title:b.title_fr,titleAr:b.title_ar,sub:String(b.subtitle_fr??''),subAr:String(b.subtitle_ar??''),slug:deriveSlug(b.link_url ?? b.link_slug)})));
      setRates((rateRes.data ?? []).map((r:any)=>({
        id: Number(r.wilaya_id ?? r.wilaya_code),
        code: String(r.wilaya_code),
        fr: r.wilaya_name_fr,
        ar: r.wilaya_name_ar,
        home: Number(r.home_fee_dzd ?? r.home_price_dzd ?? 0),
        desk: Number(r.stopdesk_fee_dzd ?? r.desk_price_dzd ?? 0),
        active: Boolean(r.is_active),
        stopdesks: (Array.isArray(r.stopdesks) ? r.stopdesks : []).map((d:any)=>({center_id:String(d.center_id ?? ''),name_fr:String(d.name_fr ?? ''),name_ar:String(d.name_ar ?? d.name_fr ?? ''),commune_name:String(d.commune_name ?? ''),address:String(d.address ?? '')})),
        communes: (Array.isArray(r.communes) ? r.communes : []).map((c:any)=>({name:String(c?.name ?? ''),has_stop_desk:Boolean(c?.has_stop_desk),is_deliverable:c?.is_deliverable !== false})).filter((c:any)=>c.name),
      })));
      setCourier((settingsRes.data ?? null) as CourierSettings | null);
      setStoreLoading(false);
    };
    void load();
    return ()=>{cancelled=true;};
  }, [lang]);
  useEffect(() => {
    if (slide >= slides.length) setSlide(0);
    const timer = window.setInterval(() => setSlide((current) => (current + 1) % slides.length), 5500);
    return () => window.clearInterval(timer);
  }, [slides.length, slide]);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
  }, [lang, rtl]);

  const filteredProducts = useMemo(() => products.filter((product) => {
    const categoryMatch = category === 'all' || product.category === category;
    const colorMatch = !colorFilter || product.variants.some((v) => variantMatchesColor(v, colorFilter));
    const text = `${product.title} ${product.titleAr} ${product.description} ${product.descriptionAr}`.toLowerCase();
    const searchMatch = !query.trim() || text.includes(query.trim().toLowerCase());
    return categoryMatch && colorMatch && searchMatch;
  }), [products, category, colorFilter, query]);
  const cartCount = cart.reduce((sum, line) => sum + line.qty, 0);
  const cartSubtotal = cart.reduce((sum, line) => sum + (products.find((p) => p.id === line.productId)?.price ?? 0) * line.qty, 0);
  const openProduct = (product: Product) => {
    const preferredVariant = colorFilter && product.variants.some((v) => variantMatchesColor(v, colorFilter))
      ? product.variants.find((v) => variantMatchesColor(v, colorFilter))!.id
      : selectedColors[product.id] ?? product.variants[0].id;
    setSelectedColors((state) => ({ ...state, [product.id]: preferredVariant }));
    setSelectedProduct(product); setDetailImage(0); setSelectedSize(product.sizes[0] ?? ''); setDrawer(null);
    trackViewContent({ id: product.id, name: lang === 'ar' ? product.titleAr : product.title, price_dzd: product.price, category: product.category });
  };
  const toggleFavorite = (id: string) => setFavorites((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  const addToCart = (product: Product, variantId: string, size: string) => {
    setCart((current) => {
      const found = current.find((line) => line.productId === product.id && line.variantId === variantId && line.size === size);
      return found ? current.map((line) => line === found ? { ...line, qty: line.qty + 1 } : line) : [...current, { productId: product.id, variantId, size, qty: 1 }];
    });
    trackAddToCart({ id: product.id, name: lang === 'ar' ? product.titleAr : product.title, price_dzd: product.price, quantity: 1 });
  };
  const updateQty = (line: CartLine, delta: number) => setCart((current) => current.map((item) => item === line ? { ...item, qty: Math.max(1, item.qty + delta) } : item));
  const removeLine = (line: CartLine) => setCart((current) => current.filter((item) => item !== line));
  const setLangAndMenu = (next: Lang) => { setLang(next); setMobileMenu(false); };

  const productVariant = selectedProduct ? activeVariant(selectedProduct, selectedColors[selectedProduct.id]) : null;
  const favoriteProducts = products.filter((product) => favorites.includes(product.id));
  const selectedOrderItems: OrderLine[] = selectedProduct && productVariant ? [{product_id:selectedProduct.id,title_fr:selectedProduct.title,title_ar:selectedProduct.titleAr,quantity:1,unit_price_dzd:selectedProduct.price,size:selectedSize,color_fr:productVariant.name,color_ar:productVariant.nameAr}] : [];
  const cartOrderItems: OrderLine[] = cart.flatMap((line)=>{const product=products.find((p)=>p.id===line.productId);if(!product)return [];const variant=activeVariant(product,line.variantId);return [{product_id:product.id,title_fr:product.title,title_ar:product.titleAr,quantity:line.qty,unit_price_dzd:product.price,size:line.size,color_fr:variant.name,color_ar:variant.nameAr}];});
  const hero = slides[Math.min(slide, slides.length - 1)];
  const closeOverlay = () => { setSelectedProduct(null); setDrawer(null); };
  const openCart = () => {
    setDrawer('cart');
    if (cartOrderItems.length > 0) {
      trackInitiateCheckout({
        items: cartOrderItems.map((i) => ({ id: i.product_id, name: lang === 'ar' ? i.title_ar : i.title_fr, price_dzd: i.unit_price_dzd, quantity: i.quantity })),
        total_dzd: cartSubtotal,
      });
    }
  };
  const detailImages = productVariant ? productVariant.images.filter(Boolean) : [];

  return (
    <main dir={rtl ? 'rtl' : 'ltr'} className="min-h-screen bg-[#0B0B0B] pb-[76px] text-[#FAF8F5] md:pb-0">
      {/* Announcement — store identity */}
      <div className="border-b border-[#D4AF37]/20 bg-[#0B0B0B] px-3 py-2 text-center text-[9.5px] font-medium leading-relaxed tracking-[.05em] text-[#D4AF37] sm:text-[11px]">
        {t.announcement.split('0793496976')[0]}
        <Price className="font-bold">0793496976</Price>
        {t.announcement.split('0793496976')[1]}
      </div>

      {/* RTL-safe header — logo row first, expandable search row underneath (no overlap at 375px) */}
      <header className="sticky top-0 z-30 border-b border-[#D4AF37]/25 bg-[#0B0B0B]/95 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:h-16 sm:px-8 lg:h-[76px] lg:px-12">
          <div className="flex shrink-0 items-center gap-1">
            <button onClick={() => setMobileMenu(true)} className="p-1.5 lg:hidden" aria-label="Menu"><Menu size={20} strokeWidth={1.7} /></button>
            <nav className="hidden items-center gap-6 text-[11px] font-medium uppercase tracking-[.13em] text-[#9A948A] lg:flex">
              <a href="#shop" className="transition hover:text-[#D4AF37]">{t.shop}</a>
              <a href="#categories" className="transition hover:text-[#D4AF37]">{t.categories}</a>
              <a href="#contact" className="transition hover:text-[#D4AF37]">{t.contact}</a>
            </nav>
          </div>
          <button
            type="button"
            onClick={() => { setCategory('all'); setColorFilter(null); setQuery(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            className="flex min-w-0 flex-1 items-center justify-center lg:flex-none"
            aria-label="Aline Abaya Couture — accueil"
          >
            <img src="/logo.svg" alt="Aline Abaya Couture" className="h-12 w-auto object-contain" />
          </button>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
            <button type="button" onClick={() => setSearchOpen((v) => !v)} className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-[#161616]" aria-label={t.search}><Search size={18} strokeWidth={1.7} /></button>
            <div className="flex items-center rounded-full border border-[#D4AF37]/40 p-0.5 text-[10px] font-semibold">
              <button onClick={() => setLangAndMenu('fr')} className={`rounded-full px-2.5 py-1.5 transition ${lang === 'fr' ? 'bg-[#D4AF37] text-[#0B0B0B]' : 'text-[#9A948A]'}`}>FR</button>
              <button onClick={() => setLangAndMenu('ar')} className={`rounded-full px-2.5 py-1.5 transition ${lang === 'ar' ? 'bg-[#D4AF37] text-[#0B0B0B]' : 'text-[#9A948A]'}`}>AR</button>
            </div>
            <button type="button" onClick={openCart} className="relative flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-[#161616]" aria-label={t.cart}><ShoppingBag size={18} strokeWidth={1.7} />{cartCount > 0 && <Price className="absolute -end-0.5 -top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#D4AF37] px-1 text-[9px] font-bold text-[#0B0B0B]">{cartCount}</Price>}</button>
          </div>
        </div>
        {searchOpen && (
          <div className="border-t border-[#D4AF37]/15 bg-[#0B0B0B] px-3 py-2.5 sm:px-8">
            <div className="mx-auto flex w-full max-w-3xl items-center gap-2">
              <Search size={17} className="shrink-0 text-[#D4AF37]" />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} className="min-w-0 flex-1 border-b border-[#3A3A3A] bg-transparent py-2 text-sm text-[#FAF8F5] placeholder:text-[#6E6A63] focus:border-[#D4AF37]" />
              <button onClick={() => { setSearchOpen(false); setQuery(''); }} aria-label={t.close} className="text-[#9A948A]"><X size={17} /></button>
            </div>
          </div>
        )}
      </header>

      {storeError && <div className="mx-auto mt-3 max-w-[1440px] px-4 sm:px-8 lg:px-12"><p className="rounded-xl border border-[#D4AF37]/40 bg-[#1B1810] px-4 py-3 text-[11px] text-[#F0C75E]">{storeError}</p></div>}

      {mobileMenu && <div className="fixed inset-0 z-[60] bg-black/60 lg:hidden" onClick={() => setMobileMenu(false)}><div onClick={(e) => e.stopPropagation()} className="absolute start-0 top-0 h-full w-[82%] max-w-[330px] border-e border-[#D4AF37]/25 bg-[#0F0F0F] p-6 shadow-xl"><div className="mb-10 flex items-center justify-between"><img src="/logo.svg" alt="Aline Abaya Couture" className="h-10 w-auto object-contain" /><button onClick={() => setMobileMenu(false)} aria-label={t.close} className="text-[#9A948A]"><X /></button></div><div className="space-y-5">{categoryFilters.map((cat) => <button key={cat.id} onClick={() => { setCategory(cat.id); setMobileMenu(false); document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' }); }} className="block w-full text-start text-lg font-medium text-[#FAF8F5] transition hover:text-[#D4AF37]">{cat[lang]}</button>)}</div><div className="mt-10 border-t border-[#2E2E2E] pt-5 text-[11px] leading-5 text-[#9A948A]">{t.announcement}</div><a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 text-[12px] font-bold text-[#D4AF37]"><MessageCircle size={15} /><Price>{WHATSAPP_DISPLAY}</Price></a></div></div>}

      {/* Hero — vertical 9:16 banner: aspect-[9/16] on mobile, centered max-w-md luxury showcase on desktop */}
      <section className="relative overflow-hidden bg-[#0B0B0B]">
        <div className="pointer-events-none absolute inset-y-0 start-0 hidden w-[calc(50%-256px)] items-center justify-end pe-10 lg:flex">
          <div className="text-end">
            <div className="ms-auto mb-4 h-px w-36 bg-[#D4AF37]/60" />
            <p className="font-serif text-[26px] leading-tight text-[#D4AF37]">{rtl ? t.heroSideTop : 'Chic abaya'}<br /><span className="text-[#FAF8F5]">made in UAE 🇦🇪</span></p>
            <p className="mt-3 text-[9px] font-semibold tracking-[.3em] text-[#FAF8F5]/50">ALINE ABAYA COUTURE</p>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-y-0 end-0 hidden w-[calc(50%-256px)] items-center ps-10 lg:flex">
          <div>
            <div className="mb-4 h-px w-36 bg-[#D4AF37]/60" />
            <p className="font-serif text-[22px] leading-tight text-[#FAF8F5]">{rtl ? 'توصيل 58 ولاية' : 'Livraison'}<br /><span className="text-[#D4AF37]">{rtl ? 'الدفع عند الاستلام' : '58 wilayas'}</span></p>
            <p className="mt-3 text-[9px] font-semibold tracking-[.3em] text-[#FAF8F5]/50">COD · WHATSAPP <Price>{WHATSAPP_DISPLAY}</Price></p>
          </div>
        </div>

        <div className="mx-auto max-w-[1440px] px-3 py-4 sm:px-8 sm:py-6 lg:px-12 lg:py-10">
          <div className="relative mx-auto max-w-md">
            <div className="relative aspect-[9/16] overflow-hidden rounded-[22px] border border-[#D4AF37]/30 bg-[#161616] shadow-[0_30px_80px_rgba(0,0,0,.55)]">
              {slides.map((item, i) => item.image ? (
                <img key={item.id} src={item.image} alt={item.title} className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-1000 ${i === slide ? 'opacity-100' : 'opacity-0'}`} />
              ) : (
                <div key={item.id} className={`absolute inset-0 bg-[radial-gradient(ellipse_at_70%_20%,#2A2415,#161616_60%,#0B0B0B)] transition-opacity duration-1000 ${i === slide ? 'opacity-100' : 'opacity-0'}`} />
              ))}
              <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/25 to-black/80" />
              <div className="absolute inset-0 flex flex-col justify-end px-6 pb-16 sm:px-8">
                <div key={hero.id} className="animate-in">
                  <span className="mb-4 flex items-center gap-2 text-[9px] font-semibold tracking-[.24em] text-[#D4AF37]"><span className="h-px w-7 bg-[#D4AF37]" />{hero.eyebrow}</span>
                  <h1 className="whitespace-pre-line font-serif text-[30px] font-medium leading-[1.1] tracking-[-.03em] text-[#FAF8F5] sm:text-[36px]">{rtl ? hero.titleAr : hero.title}</h1>
                  <p className="mt-3 text-[12px] leading-6 text-[#FAF8F5]/85">{(rtl ? hero.subAr : hero.sub) || t.heroNote} · {rtl ? 'توصيل إلى 58 ولاية' : 'Livraison 58 wilayas'}</p>
                  <button onClick={() => { setCategory(hero.category); setColorFilter(null); document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' }); }} className="mt-6 inline-flex items-center gap-3 rounded-full bg-[#D4AF37] px-5 py-3 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454]">{rtl ? 'تسوقي الآن' : 'Découvrir la boutique'}<span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0B0B0B]/15"><ArrowUpRight size={14} /></span></button>
                </div>
              </div>
              <div className="absolute bottom-4 end-4 flex items-center gap-2">
                <button onClick={() => setSlide((slide + slides.length - 1) % slides.length)} className="flex h-9 w-9 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#0B0B0B]/60 text-[#FAF8F5] backdrop-blur" aria-label="Previous slide">{rtl ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}</button>
                <div className="flex gap-1.5">{slides.map((_, i) => <button key={i} onClick={() => setSlide(i)} aria-label={`Slide ${i + 1}`} className={`h-1 rounded-full transition-all ${i === slide ? 'w-7 bg-[#D4AF37]' : 'w-3 bg-white/40'}`} />)}</div>
                <button onClick={() => setSlide((slide + 1) % slides.length)} className="flex h-9 w-9 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#0B0B0B]/60 text-[#FAF8F5] backdrop-blur" aria-label="Next slide">{rtl ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}</button>
              </div>
              <span className="absolute bottom-5 start-5 text-[9px] font-medium tracking-[.16em] text-[#D4AF37]">
                <Price>0{slide + 1}</Price> <span className="mx-1 text-white/60">/</span> <Price>0{slides.length}</Price>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Categories + top colour filter bar */}
      <section id="categories" className="mx-auto max-w-[1440px] px-4 pt-8 sm:px-8 sm:pt-12 lg:px-12">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[9px] font-bold tracking-[.23em] text-[#D4AF37]">{rtl ? 'تسوقي حسب اللون والفئة' : 'CATÉGORIES & COULEURS'}</p>
            <h2 className="mt-2 font-serif text-[23px] font-medium tracking-[-.025em] text-[#FAF8F5] sm:text-[28px]">{t.categories}</h2>
          </div>
          <SlidersHorizontal size={17} className="mb-1 text-[#D4AF37]" />
        </div>
        <div className="scrollbar-hide mt-5 flex gap-2 overflow-x-auto pb-1">
          {categoryFilters.map((cat) => (
            <button key={cat.id} onClick={() => setCategory(cat.id)} className={`shrink-0 rounded-full border px-4 py-2.5 text-[11px] font-medium transition ${category === cat.id ? 'border-[#D4AF37] bg-[#D4AF37] text-[#0B0B0B]' : 'border-[#2E2E2E] bg-[#161616] text-[#C9C4BB] hover:border-[#D4AF37]/60'}`}>{cat[lang]}</button>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <span className="shrink-0 text-[10px] font-semibold text-[#D4AF37]">{t.filterByColor}</span>
          <button onClick={() => setColorFilter(null)} className={`shrink-0 rounded-full border px-3 py-1.5 text-[10px] font-medium transition ${colorFilter === null ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#D4AF37]' : 'border-[#2E2E2E] text-[#9A948A]'}`}>{t.allColors}</button>
          <div className="scrollbar-hide flex items-center gap-2.5 overflow-x-auto py-1">
            {COLOR_FILTERS.map((color) => (
              <button
                key={color.id}
                onClick={() => setColorFilter(colorFilter === color.id ? null : color.id)}
                title={lang === 'ar' ? color.ar : color.fr}
                aria-label={lang === 'ar' ? color.ar : color.fr}
                aria-pressed={colorFilter === color.id}
                className={`h-[24px] w-[24px] shrink-0 rounded-full border-2 transition ${colorFilter === color.id ? 'border-[#D4AF37] ring-2 ring-[#D4AF37]/40' : 'border-[#3A3A3A] hover:scale-110'}`}
                style={{ background: color.hex }}
              />
            ))}
          </div>
        </div>
      </section>

      {/* Catalogue — 2-column mobile grid, 3–4 columns desktop */}
      <section id="shop" className="mx-auto max-w-[1440px] px-4 pb-16 pt-8 sm:px-8 sm:pt-10 lg:px-12">
        <div className="mb-5 flex items-end justify-between sm:mb-7">
          <div>
            <p className="text-[9px] font-bold tracking-[.22em] text-[#D4AF37]">{t.collectionName}</p>
            <h2 className="mt-2 font-serif text-[25px] font-medium tracking-[-.03em] text-[#FAF8F5] sm:text-[34px]">{query ? t.searchResults : t.collection}</h2>
            <p className="mt-1 text-[11px] text-[#9A948A]">{t.edit}</p>
          </div>
          <span className="hidden text-[10px] text-[#9A948A] sm:block"><Price>{filteredProducts.length}</Price> {rtl ? 'منتجات' : 'pièces'}</span>
        </div>
        {storeLoading ? (
          <div className="rounded-2xl border border-dashed border-[#2E2E2E] py-16 text-center text-sm text-[#9A948A]">{rtl ? 'جارٍ تحميل المنتجات…' : 'Chargement de la collection…'}</div>
        ) : filteredProducts.length ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-10 lg:grid-cols-4 lg:gap-x-6">
            {filteredProducts.map((product, index) => (
              <ProductCard
                key={product.id}
                product={product}
                index={index}
                lang={lang}
                t={t}
                favorite={favorites.includes(product.id)}
                onToggleFavorite={toggleFavorite}
                selectedVariantId={colorFilter && product.variants.some((v) => variantMatchesColor(v, colorFilter)) ? (selectedColors[product.id] ?? product.variants.find((v) => variantMatchesColor(v, colorFilter))!.id) : selectedColors[product.id]}
                onSelectVariant={(productId, variantId) => setSelectedColors((state) => ({ ...state, [productId]: variantId }))}
                onOpen={openProduct}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#2E2E2E] py-16 text-center text-sm text-[#9A948A]">{t.noResults}</div>
        )}
        <div className="mt-10 flex justify-center">
          <button onClick={() => { setCategory('all'); setColorFilter(null); setQuery(''); }} className="rounded-full border border-[#D4AF37]/50 px-6 py-3 text-[11px] font-semibold text-[#D4AF37] transition hover:bg-[#D4AF37]/10">{t.seeAll}<span className="ms-2">{rtl ? '←' : '→'}</span></button>
        </div>
      </section>

      {/* Delivery band */}
      <section className="mx-3 mb-12 overflow-hidden rounded-[20px] border border-[#D4AF37]/25 bg-[#161616] sm:mx-8 lg:mx-12">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 px-6 py-9 text-center sm:flex-row sm:px-10 sm:py-8 sm:text-start">
          <div>
            <p className="text-[9px] font-bold tracking-[.2em] text-[#D4AF37]">{rtl ? 'خدمة محلية، بكل عناية' : 'LE PLAISIR DE RECEVOIR'}</p>
            <h3 className="mt-2 font-serif text-[20px] text-[#FAF8F5] sm:text-[25px]">{t.delivery}</h3>
            <p className="mt-1 text-[11px] text-[#9A948A]">{t.heroNote}</p>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-semibold text-[#FAF8F5]">
            <span className="flex items-center gap-2"><Truck size={17} className="text-[#D4AF37]" />{rtl ? 'توصيل موثوق' : 'Livraison suivie'}</span>
            <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-[#D4AF37]"><MessageCircle size={16} /><Price>{WHATSAPP_DISPLAY}</Price></a>
            <a href={`tel:${WHATSAPP_DISPLAY}`} className="hidden items-center gap-2 text-[#D4AF37] sm:flex"><Phone size={15} /><Price>{WHATSAPP_DISPLAY}</Price></a>
          </div>
        </div>
      </section>

      <footer id="contact" className="border-t border-[#D4AF37]/25 px-5 py-9 text-center">
        <img src="/logo.svg" alt="Aline Abaya Couture" className="mx-auto h-12 w-auto object-contain" />
        <p className="mt-3 text-[9px] font-semibold tracking-[.2em] text-[#D4AF37]">VENTE DE CHIC ABAYA MADE IN UAE 🇦🇪</p>
        <p className="mt-2 text-[11px] text-[#9A948A]">{rtl ? 'أهلاً وسهلاً بكم · التوصيل متوفر في 58 ولاية' : 'Soyez les bienvenues · Livraison disponible 58 wilayas'}</p>
        <div className="mt-4 flex items-center justify-center gap-5 text-[11px] font-bold text-[#D4AF37]">
          <a href={`tel:${WHATSAPP_DISPLAY}`} className="flex items-center gap-1.5 hover:underline"><Phone size={14} /><Price>{WHATSAPP_DISPLAY}</Price></a>
          <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 hover:underline"><MessageCircle size={14} />WhatsApp</a>
        </div>
        <p className="mt-5 text-[9px] tracking-[.14em] text-[#5A564F]">© <Price>{new Date().getFullYear()}</Price> ALINE ABAYA COUTURE · ALGER, DZ</p>
      </footer>

      {/* Fixed glassmorphic dark-and-gold mobile bottom navigation */}
      <nav className="glass-dark fixed inset-x-0 bottom-0 z-30 border-t border-[#D4AF37]/35 px-5 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur-xl md:hidden">
        <div className="mx-auto flex max-w-md items-center justify-around">
          <button onClick={() => { setDrawer(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="flex min-w-[80px] flex-col items-center gap-1 py-1 text-[#D4AF37]">
            <span className="flex h-6 items-center"><Store size={19} /></span>
            <span className="text-[9px] font-semibold">{t.shop}</span>
          </button>
          <button onClick={() => setDrawer('favorites')} className={`flex min-w-[80px] flex-col items-center gap-1 py-1 ${drawer === 'favorites' ? 'text-[#D4AF37]' : 'text-[#FAF8F5]/65'}`}>
            <span className="relative flex h-6 items-center"><Heart size={19} />{favorites.length > 0 && <Price className="absolute -end-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D4AF37] px-1 text-[8px] font-bold text-[#0B0B0B]">{favorites.length}</Price>}</span>
            <span className="text-[9px] font-medium">{t.favorites}</span>
          </button>
          <button onClick={openCart} className={`flex min-w-[80px] flex-col items-center gap-1 py-1 ${drawer === 'cart' ? 'text-[#D4AF37]' : 'text-[#FAF8F5]/65'}`}>
            <span className="relative flex h-6 items-center"><ShoppingBag size={19} />{cartCount > 0 && <Price className="absolute -end-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D4AF37] px-1 text-[8px] font-bold text-[#0B0B0B]">{cartCount}</Price>}</span>
            <span className="text-[9px] font-medium">{t.basket}</span>
          </button>
        </div>
      </nav>

      {(selectedProduct || drawer) && <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) closeOverlay(); }}>
        {selectedProduct && productVariant && <div className="drawer-in absolute inset-x-0 bottom-0 flex max-h-[94vh] flex-col overflow-hidden rounded-t-[22px] border-t border-[#D4AF37]/30 bg-[#111111] shadow-2xl md:inset-y-0 md:inset-x-auto md:end-0 md:h-full md:max-h-none md:w-[min(840px,78vw)] md:rounded-none md:border-s md:border-t-0">
          <div className="flex shrink-0 items-center justify-between border-b border-[#2A2A2A] px-4 py-3 sm:px-6">
            <button onClick={closeOverlay} className="flex items-center gap-2 text-[11px] font-medium text-[#9A948A]"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#161616] text-[#D4AF37]"><ArrowLeft size={15} /></span>{t.detailBack}</button>
            <button onClick={() => toggleFavorite(selectedProduct.id)} aria-label={favorites.includes(selectedProduct.id) ? t.removeFavorite : t.addFavorite} className={`flex h-9 w-9 items-center justify-center rounded-full ${favorites.includes(selectedProduct.id) ? 'text-[#D4AF37]' : 'text-[#FAF8F5]'}`}><Heart size={18} fill={favorites.includes(selectedProduct.id) ? 'currentColor' : 'none'} /></button>
          </div>
          <div className="scrollbar-hide overflow-y-auto"><div className="grid md:grid-cols-2">
            <div className="relative bg-[#0F0F0F] md:min-h-[650px]">
              <div className="relative aspect-[3/4] md:sticky md:top-0 md:aspect-auto md:h-[calc(100vh-58px)]">
                <img src={detailImages[detailImage % Math.max(detailImages.length, 1)] ?? ''} alt={rtl ? selectedProduct.titleAr : selectedProduct.title} className="h-full w-full object-cover object-top" />
                {selectedProduct.oldPrice && <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="price absolute start-4 top-4 rounded-full border border-[#D4AF37] bg-[#0B0B0B] px-3 py-1.5 text-[10px] font-bold text-[#D4AF37]">-<Price>{percentOff(selectedProduct)}</Price>%</span>}
                {detailImages.length > 1 && <>
                  <div className="absolute bottom-4 start-0 end-0 flex justify-center gap-2">{detailImages.map((_, i) => <button key={i} onClick={() => setDetailImage(i)} aria-label={`Image ${i+1}`} className={`h-1.5 rounded-full ${detailImage % detailImages.length === i ? 'w-6 bg-[#D4AF37]' : 'w-2 bg-white/60'}`} />)}</div>
                  <button onClick={() => setDetailImage((detailImage + detailImages.length - 1) % detailImages.length)} className="absolute start-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0B0B]/80 text-[#FAF8F5]"><ChevronLeft size={17} /></button>
                  <button onClick={() => setDetailImage((detailImage + 1) % detailImages.length)} className="absolute end-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-[#0B0B0B]/80 text-[#FAF8F5]"><ChevronRight size={17} /></button>
                </>}
              </div>
            </div>
            <div className="px-5 pb-8 pt-6 sm:px-8 md:px-7 md:py-8">
              <div className="flex items-center gap-1.5 text-[10px] text-[#9A948A]"><span className="tracking-[.12em] text-[#D4AF37]">{t.collectionName.toUpperCase()}</span><span>·</span><span className="flex items-center gap-1 text-[#FAF8F5]"><Star size={11} fill="#D4AF37" stroke="#D4AF37" /><Price>{selectedProduct.rating.toFixed(1)}</Price></span><span>(<Price>{selectedProduct.reviews}</Price> {t.reviews})</span></div>
              <h2 className="mt-2 font-serif text-[28px] font-medium tracking-[-.03em] text-[#FAF8F5] sm:text-[34px]">{rtl ? selectedProduct.titleAr : selectedProduct.title}</h2>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Price className="text-[17px] font-bold text-[#D4AF37]">{formatDzd(selectedProduct.price, lang)}</Price>
                {selectedProduct.oldPrice && <Price className="text-[12px] text-[#6E6A63] line-through">{formatDzd(selectedProduct.oldPrice, lang)}</Price>}
                <span className="flex items-center gap-1 text-[10px] text-[#6FD39A]"><Check size={12} />{t.available}</span>
              </div>
              <p className="mt-4 text-[12px] leading-6 text-[#9A948A]">{rtl ? selectedProduct.descriptionAr : selectedProduct.description}</p>
              <div className="mt-6">
                <div className="mb-2.5 flex items-center justify-between"><span className="text-[11px] font-semibold text-[#FAF8F5]">{t.color}</span><span className="text-[10px] text-[#9A948A]">{rtl ? productVariant.nameAr : productVariant.name}</span></div>
                <div className="flex gap-2.5">{selectedProduct.variants.map((v) => <button key={v.id} onClick={() => { setSelectedColors((state) => ({ ...state, [selectedProduct.id]: v.id })); setDetailImage(0); }} aria-label={rtl ? v.nameAr : v.name} title={rtl ? v.nameAr : v.name} className={`h-8 w-8 rounded-full border-[4px] border-[#111111] transition ${productVariant.id === v.id ? 'ring-2 ring-[#D4AF37]' : 'ring-1 ring-[#3A3A3A]'}`} style={{ backgroundColor: v.hex }} />)}</div>
              </div>
              {selectedProduct.sizes.length > 0 && <div className="mt-6">
                <div className="mb-2.5 flex items-center justify-between"><span className="text-[11px] font-semibold text-[#FAF8F5]">{t.size}</span><span className="text-[10px] text-[#9A948A]">{rtl ? 'مقاسات العباية' : 'Tailles abaya'}</span></div>
                <div className="flex flex-wrap gap-2">{selectedProduct.sizes.map((size) => <button key={size} onClick={() => setSelectedSize(size)} className={`min-w-[46px] rounded-lg border px-3 py-2 text-[12px] font-medium transition ${selectedSize === size ? 'border-[#D4AF37] bg-[#D4AF37] text-[#0B0B0B]' : 'border-[#2E2E2E] bg-[#161616] text-[#FAF8F5] hover:border-[#D4AF37]'}`}><Price>{size}</Price></button>)}</div>
              </div>}
              <div className="mt-6 grid grid-cols-2 gap-2">
                <button onClick={() => addToCart(selectedProduct, productVariant.id, selectedSize)} className="flex items-center justify-center gap-2 rounded-xl border border-[#D4AF37] px-3 py-3 text-[11px] font-bold text-[#D4AF37] transition hover:bg-[#D4AF37]/10"><ShoppingBag size={15} />{t.addToCart}</button>
                <button onClick={() => document.getElementById('cod-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="rounded-xl bg-[#D4AF37] px-3 py-3 text-[11px] font-bold text-[#0B0B0B] transition hover:bg-[#E5C454]">{t.placeOrder}</button>
              </div>
              <div className="mt-8 border-t border-[#2A2A2A] pt-6"><h3 className="font-serif text-[19px] text-[#FAF8F5]">{t.details}</h3><p className="mt-2 text-[11px] leading-5 text-[#9A948A]">{rtl ? 'تفاصيل أنيقة وجودة مختارة بعناية. توصيل مع الدفع عند الاستلام إلى كل الولايات.' : t.composition}</p><div className="mt-4 flex items-center gap-2 rounded-xl border border-[#2A2A2A] bg-[#161616] px-3 py-3 text-[10px] text-[#C9C4BB]"><Truck size={15} className="text-[#D4AF37]" />{t.deliveryInfo}</div></div>
              <div className="mt-8 border-t border-[#2A2A2A] pt-6"><ReviewSection key={selectedProduct.id} productId={selectedProduct.id} lang={lang} t={t} /></div>
              <div id="cod-form" className="mt-8 scroll-mt-6 border-t border-[#2A2A2A] pt-6">
                <div className="mb-4"><p className="text-[9px] font-bold tracking-[.18em] text-[#D4AF37]">{t.cod.toUpperCase()}</p><h3 className="mt-1 font-serif text-[21px] text-[#FAF8F5]">{t.titleForm}</h3><p className="mt-1 text-[10px] text-[#9A948A]">{t.orderTrust}</p></div>
                <CodForm subtotal={selectedProduct.price} lang={lang} t={t} items={selectedOrderItems} rates={rates} settings={courier} compact />
              </div>
            </div>
          </div></div>
        </div>}

        {drawer && <div className="drawer-in absolute inset-x-0 bottom-0 flex max-h-[90vh] flex-col overflow-hidden rounded-t-[22px] border-t border-[#D4AF37]/30 bg-[#111111] shadow-2xl md:inset-y-0 md:inset-x-auto md:end-0 md:h-full md:max-h-none md:w-[min(500px,92vw)] md:rounded-none md:border-s md:border-t-0">
          <div className="flex items-center justify-between border-b border-[#2A2A2A] px-5 py-4"><h2 className="font-serif text-[23px] text-[#FAF8F5]">{drawer === 'cart' ? t.cart : t.favorites}</h2><button onClick={closeOverlay} className="flex h-9 w-9 items-center justify-center rounded-full bg-[#161616] text-[#D4AF37]" aria-label={t.close}><X size={17} /></button></div>
          <div className="scrollbar-hide flex-1 overflow-y-auto px-5 py-4">
            {drawer === 'cart' ? <>
              {cart.length === 0 ? <div className="flex h-48 flex-col items-center justify-center gap-3 text-center text-[#9A948A]"><ShoppingBag size={28} strokeWidth={1.3} /><p className="text-[12px]">{t.emptyCart}</p><button onClick={closeOverlay} className="mt-1 text-[11px] font-semibold text-[#D4AF37] underline underline-offset-4">{t.continue}</button></div> : <>
                <div className="space-y-4">{cart.map((line, i) => { const product = products.find((p) => p.id === line.productId)!; const variant = activeVariant(product, line.variantId); return <div key={`${line.productId}-${line.variantId}-${line.size}-${i}`} className="flex gap-3 border-b border-[#242424] pb-4"><img src={variant.images[0]} alt="" className="h-[92px] w-[72px] rounded-lg object-cover object-top" /><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><div><p className="text-[12px] font-semibold text-[#FAF8F5]">{rtl ? product.titleAr : product.title}</p><p className="mt-1 text-[10px] text-[#9A948A]">{rtl ? variant.nameAr : variant.name}{line.size ? ` · ` : ''}{line.size && <Price>{line.size}</Price>}</p></div><button onClick={() => removeLine(line)} className="text-[10px] text-[#9A948A] underline">{t.remove}</button></div><div className="mt-3 flex items-center justify-between"><div className="flex items-center gap-2 rounded-full border border-[#2E2E2E] px-2 py-1"><button onClick={() => line.qty === 1 ? removeLine(line) : updateQty(line, -1)} aria-label="Decrease"><Minus size={12} /></button><Price className="w-4 text-center text-[10px] font-bold">{line.qty}</Price><button onClick={() => updateQty(line, 1)} aria-label="Increase"><Plus size={12} /></button></div><Price className="text-[11px] font-bold text-[#D4AF37]">{formatDzd(product.price * line.qty, lang)}</Price></div></div></div>; })}</div>
                <div className="mt-5"><div className="mb-3 flex items-center justify-between text-[12px] font-semibold text-[#FAF8F5]"><span>{t.subtotal}</span><Price className="text-[#D4AF37]">{formatDzd(cartSubtotal, lang)}</Price></div><p className="mb-5 flex items-center gap-2 rounded-lg border border-[#2A2A2A] bg-[#161616] px-3 py-2.5 text-[10px] text-[#9A948A]"><Truck size={14} className="text-[#D4AF37]" />{t.deliveryInfo}</p><h3 className="mb-3 font-serif text-[18px] text-[#FAF8F5]">{t.checkout}</h3><CodForm subtotal={cartSubtotal} lang={lang} t={t} items={cartOrderItems} rates={rates} settings={courier} compact /></div>
              </>}
            </> : favoriteProducts.length === 0 ? <div className="flex h-48 flex-col items-center justify-center gap-3 text-center text-[#9A948A]"><Heart size={27} strokeWidth={1.3} /><p className="text-[12px]">{t.favoriteEmpty}</p><button onClick={closeOverlay} className="mt-1 text-[11px] font-semibold text-[#D4AF37] underline underline-offset-4">{t.continue}</button></div> : <div className="grid grid-cols-2 gap-x-3 gap-y-6">{favoriteProducts.map((product, index) => (
                <ProductCard key={product.id} product={product} index={index} lang={lang} t={t} favorite onToggleFavorite={toggleFavorite} selectedVariantId={selectedColors[product.id]} onSelectVariant={(productId, variantId) => setSelectedColors((state) => ({ ...state, [productId]: variantId }))} onOpen={openProduct} />
              ))}</div>}
          </div>
        </div>}
      </div>}
    </main>
  );
}
