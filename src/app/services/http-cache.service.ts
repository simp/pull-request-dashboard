import { Injectable } from '@angular/core';

interface CacheEntry {
  etag: string;
  body: unknown;
}

const LS_KEY = 'gh-etag-cache-v1';
/** Soft cap on cached entries; the whole cache is dropped if exceeded. */
const MAX_ENTRIES = 1500;

/**
 * Conditional-GET cache for the GitHub REST API. Each response's ETag is stored
 * (in memory + localStorage) and sent back as `If-None-Match` on the next
 * request for the same URL; GitHub then answers unchanged data with `304 Not
 * Modified`, which does NOT count against the REST rate limit. GitHub exposes
 * `ETag` and allows `If-None-Match` via CORS, so this works from the browser.
 *
 * Persisting to localStorage means the savings survive page reloads (and even a
 * fresh tab, once the user re-enters their token and rescans).
 */
@Injectable({ providedIn: 'root' })
export class HttpCacheService {
  private mem = new Map<string, CacheEntry>();
  private loaded = false;

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) this.mem = new Map(Object.entries(JSON.parse(raw) as Record<string, CacheEntry>));
    } catch {
      /* corrupt or unavailable — start empty */
    }
  }

  /**
   * GET `url` with the given headers, revalidating via ETag when possible.
   * Returns parsed JSON; a `304` yields the cached body at no rate-limit cost.
   */
  async getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
    this.load();
    const cached = this.mem.get(url);
    const reqHeaders: Record<string, string> = { ...headers };
    if (cached?.etag) reqHeaders['If-None-Match'] = cached.etag;

    // `no-store` keeps the browser's own HTTP cache out of the way so our
    // explicit conditional request always reaches the server.
    const res = await fetch(url, { headers: reqHeaders, cache: 'no-store' });

    if (res.status === 304 && cached) return cached.body as T;
    if (!res.ok) throw new Error(`GET ${url} failed: ${res.status}`);

    const etag = res.headers.get('etag');
    const body = (await res.json()) as T;
    if (etag) this.mem.set(url, { etag, body });
    return body;
  }

  /** Persist the cache to localStorage. Call once after a scan. */
  flush(): void {
    this.load();
    if (this.mem.size > MAX_ENTRIES) this.mem.clear();
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(this.mem)));
    } catch {
      // Over quota — drop the persisted cache; in-memory copy still helps.
      try {
        localStorage.removeItem(LS_KEY);
      } catch {
        /* ignore */
      }
    }
  }
}
