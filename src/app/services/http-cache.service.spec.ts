import { HttpCacheService } from './http-cache.service';

function jsonResponse(status: number, body: unknown, etag?: string): Response {
  const headers = new Headers();
  if (etag) headers.set('etag', etag);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body,
  } as unknown as Response;
}

describe('HttpCacheService', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it('caches the body and revalidates with If-None-Match, serving 304 from cache', async () => {
    const svc = new HttpCacheService();
    const calls: { url: string; headers: Record<string, string> }[] = [];

    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      // First call: 200 with an ETag. Second: 304 (unchanged).
      return calls.length === 1
        ? jsonResponse(200, { value: 1 }, '"abc"')
        : jsonResponse(304, null);
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await svc.getJson<{ value: number }>('https://api.github.com/x', { Accept: 'y' });
    expect(first).toEqual({ value: 1 });
    expect(calls[0].headers['If-None-Match']).toBeUndefined();

    const second = await svc.getJson<{ value: number }>('https://api.github.com/x', { Accept: 'y' });
    expect(second).toEqual({ value: 1 }); // served from cache on 304
    expect(calls[1].headers['If-None-Match']).toBe('"abc"');

    vi.unstubAllGlobals();
  });

  it('throws on a non-ok, non-304 status', async () => {
    const svc = new HttpCacheService();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500, null)));
    await expect(svc.getJson('https://api.github.com/boom', {})).rejects.toThrow('500');
    vi.unstubAllGlobals();
  });
});
