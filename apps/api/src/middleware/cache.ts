import type { Context, Next } from 'hono';
import type { AppEnv } from '../types.js';

// A Worker build is not a content version. Never share unversioned responses.
export function publicContentKey(request: Request, version?: string): Request | null {
  const url = new URL(request.url);
  if (!version || !/^content-v\d+-[a-f0-9]{20,64}$/.test(version) ||
      request.method !== 'GET' || url.searchParams.get('version') !== version ||
      !/^\/api\/v1\/(vocab|kanji|grammar|sentences)\/\d+$/.test(url.pathname) ||
      ['authorization','cookie','x-account-id','x-learning-track','range'].some(name => request.headers.has(name)))
    return null;
  return new Request(url.href);
}

export async function contentCacheMiddleware(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const key = publicContentKey(c.req.raw, c.env.PUBLIC_CONTENT_VERSION);
  if (key) {
    const hit = await caches.default.match(key);
    if (hit) return hit;
  }
  await next();
  const response = c.res;
  if (!key || response.status !== 200 || response.headers.has('set-cookie') ||
      response.headers.has('vary') || response.headers.has('cache-control')) {
    c.header('Cache-Control', 'private, no-store');
    return;
  }
  c.header('Cache-Control', 'public, max-age=60');
  c.executionCtx.waitUntil(caches.default.put(key, c.res.clone()));
}
