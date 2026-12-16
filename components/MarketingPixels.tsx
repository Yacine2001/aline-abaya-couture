'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { configurePixels, trackPageView } from '@/lib/pixels';

/** Official Meta Pixel loader bootstrap — injects connect.facebook.net/en_US/fbevents.js. */
const META_BOOTSTRAP = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');`;

/** Official TikTok Pixel loader bootstrap — injects analytics.tiktok.com/i18n/pixel/events.js. */
const tiktokBootstrap = (pixelId: string): string =>
  `!function(w,d,t){w.TikAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=i;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript";o.async=!0;o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load("${pixelId}");}(window,document,'ttq');`;

/**
 * Global storefront pixel loader:
 *  - fetches meta_pixel_id / tiktok_pixel_id / pixel_enabled from
 *    public.courier_settings (id = 1),
 *  - never initializes or fires on /admin or when pixel_enabled is false,
 *  - injects each official script exactly once when its ID is non-empty,
 *  - fires trackPageView() after init and on every route change.
 */
export default function MarketingPixels() {
  const pathname = usePathname();
  const initRef = useRef(false);

  // One-time config fetch + script injection + initial PageView.
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    const client = createSupabaseBrowserClient();
    if (!client) return;
    let cancelled = false;
    client
      .from('courier_settings')
      .select('meta_pixel_id, tiktok_pixel_id, pixel_enabled')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const metaPixelId = String(data?.meta_pixel_id ?? '').trim();
        const tiktokPixelId = String(data?.tiktok_pixel_id ?? '').trim();
        const enabled = data?.pixel_enabled !== false;
        configurePixels({ metaPixelId, tiktokPixelId, enabled });

        if (!enabled) return;
        if (typeof window === 'undefined' || window.location.pathname.startsWith('/admin')) return;

        if (metaPixelId && !document.querySelector('script[data-pixel="meta"]')) {
          const el = document.createElement('script');
          el.innerHTML = META_BOOTSTRAP;
          el.dataset.pixel = 'meta';
          document.head.appendChild(el);
          window.fbq?.('init', metaPixelId);
        }
        if (tiktokPixelId && !document.querySelector('script[data-pixel="tiktok"]')) {
          const el = document.createElement('script');
          el.innerHTML = tiktokBootstrap(tiktokPixelId);
          el.dataset.pixel = 'tiktok';
          document.head.appendChild(el);
        }

        trackPageView(); // initial PageView once pixels are ready
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // PageView on every route change (no-op on /admin or when disabled).
  useEffect(() => {
    trackPageView();
  }, [pathname]);

  return null;
}
