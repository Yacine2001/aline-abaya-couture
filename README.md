# Aline Abaya Couture — Luxury Bilingual COD Storefront

Mobile-first French / Arabic (full RTL/LTR) luxury e-commerce storefront and protected Supabase admin dashboard for **Aline Abaya Couture** — an upscale Emirati abaya boutique in Algeria.

> Vente de chic abaya made in UAE 🇦🇪 | Soyez les bienvenues | Livraison disponible 58 wilayas | 📞 0793496976 · WhatsApp: +213793496976

## Design

- **Palette:** Matte Black `#0B0B0B`, Velvet Charcoal `#161616`, Champagne Gold `#D4AF37`, Ivory `#FAF8F5`.
- **Header:** RTL-safe, logo (`h-12 w-auto object-contain`), FR / AR language toggle switching all UI text and `dir="ltr"` / `dir="rtl"`, expandable mobile search in its own row (no overlap at 375px).
- **Prices:** every price, number, currency (`DA` / `دج`) and discount badge (`-20%`) is wrapped in `<span dir="ltr" style={{ unicodeBidi: 'isolate' }}>` so Arabic renders identically to French and never reverses.
- **Hero slider:** vertical `9/16` banner as slide 1 (local `public/hero/aline-hero-vertical.jpg`, synced with dynamic Supabase `banners`), framed `aspect-[9/16]` on mobile and a centered `max-w-md` luxury showcase with gold typography on desktop — vertical banners never crop or stretch.
- **Product cards:** strict `aspect-[3/4]` portrait ratio with `object-cover object-top`, 2-column mobile / 3–4 column desktop grid, grouped colour variants per model with a swipeable image carousel + clickable circular swatches, numeric abaya sizes (`52–60`), champagne-gold & matte-black discount badge with strikethrough old price.
- **Filters:** dynamic category pills + fixed colour bar (Émeraude, Rubis, Marron, Rose, Argent, Turquoise, Noir).
- **Mobile bottom bar:** fixed glassmorphic dark-and-gold navigation with 3 tabs and live counters — Boutique, Mes Favoris, Panier.
- **Reviews:** customer feedback form + list on the product detail view (Supabase `product_reviews`, with a local-storage fallback).

## Local setup

```bash
cp .env.example .env.local
# Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY
npm install
npm run dev
```

Use Node.js 20.9+ (Next.js 16 requirement). Open http://localhost:3000.

## Supabase setup

This application targets the **Aline Abaya Couture** Supabase project (`zfwuaqjuqwlalwbmimqu`) with the storefront schema: `categories`, `banners`, `products` (`color_variants` jsonb, `old_price_dzd`, numeric `sizes`), `shipping_rates` (all 58 wilayas seeded), `orders` (`customer_phone`, `wilaya_name`, capitalised `status`), `product_reviews`, and `store_settings`.

The public order submit action calls `create_public_order` — a `SECURITY DEFINER` function with the exact template signature `(p_customer_name, p_phone, p_wilaya_code, p_commune, p_delivery_type, p_items, p_subtotal_dzd, p_shipping_dzd, p_total_dzd) → integer` that inserts a pending order and returns the generated serial `order_number`. Database prices, stock, and active shipping rates are revalidated server-side before insert (client-sent totals are never trusted). The pre-existing `create_cod_order` RPC and every existing table/column remain untouched. The SQL is included in `supabase/migrations/20261216000200_create_public_order_rpc.sql` (canonical for this schema) alongside the template history files `20261215000100_add_public_cod_order_rpc.sql` and `20261215000200_secure_public_order_pricing.sql`. Reviews use `supabase/migrations/20261216000100_add_product_reviews.sql` (public read of approved reviews + public insert, admin full access).

Add an administrator in Supabase Authentication (email/password). Public signup is not used by the dashboard. `/admin` and its dashboard layout verify the Supabase user session; `/admin/login` handles password sign-in. The admin client relies on the existing authenticated RLS CRUD policies for products, banners, shipping rates, and orders.

For device uploads, create a public Supabase Storage bucket named `store-images` and configure Storage INSERT policies to permit only authorized administrators (not anonymous or ordinary users) to upload under `products/` and `banners/`. Public reads are needed for storefront images. The admin shipping table presents all 58 wilayas; save each desired fee and active setting before enabling checkout for that wilaya.

## Checkout & WhatsApp

58-wilaya Cash-on-Delivery checkout (Home Delivery vs. Stop Desk) with one-click WhatsApp confirmation pre-filled to **+213793496976**.

## Cloudflare Workers deployment

The app is configured for Cloudflare Workers via `@opennextjs/cloudflare`:

- `open-next.config.ts` — `defineCloudflareConfig()`
- `wrangler.jsonc` — worker `aline-abaya-couture`, `main: .open-next/worker.js`, `nodejs_compat`, assets binding `ASSETS`

```bash
npm run preview   # opennextjs-cloudflare build && opennextjs-cloudflare preview
npm run deploy    # opennextjs-cloudflare build && opennextjs-cloudflare deploy
```

## Scripts

- `npm run dev` — local dev server
- `npm run build` — production Next.js build
- `npm run preview` — build for Cloudflare and preview with Wrangler
- `npm run deploy` — build for Cloudflare and deploy the Worker

## Notes

Images can be external URLs or public Storage URLs stored in product color variants and banner records. The brand logo lives at `public/logo.svg` and the local vertical hero slide at `public/hero/aline-hero-vertical.jpg` — swap in final assets any time (hero slides are also managed from `/admin` → Bannières). Ratings, favorites, and cart contents are not persisted across sessions.
