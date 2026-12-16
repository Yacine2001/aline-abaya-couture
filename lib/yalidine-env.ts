import { getCloudflareContext } from '@opennextjs/cloudflare';

/**
 * Yalidine credentials are resolved at request time — never at module top-level.
 *
 * Order:
 *   1. `process.env` (Next.js `.env*` files / Node runtime)
 *   2. Cloudflare Workers runtime bindings via `getCloudflareContext({ async: true })`
 *      — required for `@opennextjs/cloudflare` deployments, where secrets live in the
 *      worker env (wrangler vars / dashboard secrets) rather than in `process.env`.
 *
 * When no Cloudflare context is available (e.g. plain `next dev` without the adapter's
 * dev initialisation), the lookup is skipped and `process.env` is used alone.
 */
export async function getYalidineEnv(): Promise<{ apiId?: string; apiToken?: string }> {
  const apiId = process.env.YALIDINE_API_ID;
  const apiToken = process.env.YALIDINE_API_TOKEN;
  if (apiId && apiToken) return { apiId, apiToken };
  try {
    const cfEnv = (await getCloudflareContext({ async: true })).env as Record<string, string | undefined>;
    return {
      apiId: apiId || cfEnv?.YALIDINE_API_ID,
      apiToken: apiToken || cfEnv?.YALIDINE_API_TOKEN,
    };
  } catch {
    return { apiId, apiToken };
  }
}
