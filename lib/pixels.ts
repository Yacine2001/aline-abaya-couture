/**
 * SSR-safe Meta (fbq) + TikTok (ttq) conversion tracking, all values in DZD.
 *
 * Every helper no-ops when:
 *  - rendered on the server (`typeof window === 'undefined'`),
 *  - tracking is disabled (`pixel_enabled === false`) or no Pixel ID is set,
 *  - the current path is `/admin`,
 *  - the official pixel script has not defined `fbq` / `ttq` yet.
 */

export type PixelItem = { id: string | number; name: string; price_dzd: number; quantity: number };

type PixelConfig = { metaPixelId: string; tiktokPixelId: string; enabled: boolean };

let config: PixelConfig = { metaPixelId: '', tiktokPixelId: '', enabled: false };

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    ttq?: {
      page: (...args: unknown[]) => void;
      track: (...args: unknown[]) => void;
      [key: string]: unknown;
    };
  }
}

/** Called by <MarketingPixels /> once the courier_settings row is fetched. */
export function configurePixels(next: Partial<PixelConfig>): void {
  config = { ...config, ...next };
}

export function getPixelConfig(): PixelConfig {
  return { ...config };
}

/** Shared gate: client-only, enabled, at least one Pixel ID, never on /admin. */
function canTrack(): boolean {
  if (typeof window === 'undefined') return false;
  if (!config.enabled) return false;
  if (window.location.pathname.startsWith('/admin')) return false;
  return Boolean(config.metaPixelId || config.tiktokPixelId);
}

function fireMeta(event: string, params: Record<string, unknown>, options?: Record<string, unknown>): void {
  if (!config.metaPixelId || typeof window.fbq !== 'function') return;
  if (options) window.fbq('track', event, params, options);
  else window.fbq('track', event, params);
}

function fireTikTok(event: string, params: Record<string, unknown>, options?: Record<string, unknown>): void {
  if (!config.tiktokPixelId || !window.ttq || typeof window.ttq.track !== 'function') return;
  if (options) window.ttq.track(event, params, options);
  else window.ttq.track(event, params);
}

/** Meta `PageView` + TikTok `page()` — called on initial load and every route change. */
export function trackPageView(): void {
  if (!canTrack()) return;
  if (config.metaPixelId && typeof window.fbq === 'function') window.fbq('track', 'PageView');
  if (config.tiktokPixelId && window.ttq && typeof window.ttq.page === 'function') window.ttq.page();
}

/** Product detail view — Meta + TikTok `ViewContent` in DZD. */
export function trackViewContent({ id, name, price_dzd, category }: { id: string | number; name: string; price_dzd: number; category?: string }): void {
  if (!canTrack()) return;
  const contents = [{ content_id: String(id), content_name: name, quantity: 1, price: Number(price_dzd) }];
  const params: Record<string, unknown> = {
    content_type: 'product',
    content_id: String(id),
    content_ids: [String(id)],
    content_name: name,
    content_category: category ?? '',
    value: Number(price_dzd),
    currency: 'DZD',
    contents,
  };
  fireMeta('ViewContent', params);
  fireTikTok('ViewContent', params);
}

/** Cart add — Meta + TikTok `AddToCart`, value = unit price × quantity. */
export function trackAddToCart({ id, name, price_dzd, quantity }: { id: string | number; name: string; price_dzd: number; quantity: number }): void {
  if (!canTrack()) return;
  const params: Record<string, unknown> = {
    content_type: 'product',
    content_id: String(id),
    content_ids: [String(id)],
    content_name: name,
    value: Number(price_dzd) * quantity,
    currency: 'DZD',
    contents: [{ content_id: String(id), content_name: name, quantity, price: Number(price_dzd) }],
  };
  fireMeta('AddToCart', params);
  fireTikTok('AddToCart', params);
}

/** Checkout opened with items in cart — Meta + TikTok `InitiateCheckout`. */
export function trackInitiateCheckout({ items, total_dzd }: { items: PixelItem[]; total_dzd: number }): void {
  if (!canTrack()) return;
  const contents = items.map((item) => ({
    content_id: String(item.id),
    content_name: item.name,
    quantity: Number(item.quantity) || 1,
    price: Number(item.price_dzd),
  }));
  const num_items = items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
  const params: Record<string, unknown> = {
    value: Number(total_dzd),
    currency: 'DZD',
    num_items,
    content_type: 'product',
    contents,
  };
  fireMeta('InitiateCheckout', params);
  fireTikTok('InitiateCheckout', params);
}

/**
 * Order confirmed — Meta `Purchase` (eventID) + TikTok `CompletePayment`
 * (event_id), both deduplicated per `order_number` via sessionStorage so a
 * refreshed confirmation screen never fires twice.
 */
export function trackPurchase({ order_number, items, total_dzd }: { order_number: string | number; items: PixelItem[]; total_dzd: number }): void {
  if (!canTrack()) return;
  const storageKey = `aline_pixel_purchase_${order_number}`;
  try {
    if (sessionStorage.getItem(storageKey) === '1') return;
  } catch {
    // sessionStorage unavailable (private mode) → fire without dedupe memory
  }

  const contents = items.map((item) => ({
    content_id: String(item.id),
    content_name: item.name,
    quantity: Number(item.quantity) || 1,
    price: Number(item.price_dzd),
  }));
  const num_items = items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
  const params: Record<string, unknown> = {
    value: Number(total_dzd),
    currency: 'DZD',
    content_type: 'product',
    contents,
    num_items,
  };

  let fired = false;
  if (config.metaPixelId && typeof window.fbq === 'function') {
    window.fbq('track', 'Purchase', params, { eventID: order_number });
    fired = true;
  }
  if (config.tiktokPixelId && window.ttq && typeof window.ttq.track === 'function') {
    window.ttq.track('CompletePayment', { ...params, order_id: order_number }, { event_id: order_number });
    fired = true;
  }

  if (fired) {
    try {
      sessionStorage.setItem(storageKey, '1');
    } catch {
      // ignore — worst case a duplicate could fire next session
    }
  }
}
