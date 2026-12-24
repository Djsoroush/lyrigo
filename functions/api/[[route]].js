// Lyrigo API on Cloudflare Pages (free): /api/lyrics, /api/status, /api/translate, /api/sync
import { findLyrics, cleanLines, cacheKey, translateLines } from '../../shared/lyrics.mjs';

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

/* ---------- Device sync (favorites and saved lines) ----------
   Each list is stored under a SHA-256 of a random private code. No name, email or Spotify ID is kept. */
const SYNC_MAX = 1000000, SYNC_TTL = 60 * 60 * 24 * 365; // a list nobody changes for a year removes itself
async function syncApi(request, env, url) {
  const reply = (obj, status) => { const r = json(obj, status); r.headers.set('Cache-Control', 'no-store'); return r; };
  if (!env.CACHE) return reply({ error: 'NO_STORE' }, 503);
  const code = request.headers.get('X-Lyrigo-Code') || '';
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) return reply({ error: 'BAD_CODE' }, 400);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lyrigo-sync:' + code));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = 'sync:' + hash, gone = 'gone:' + hash;
  // A deleted code keeps an empty marker, so another device can't upload the list again.
  if (await env.CACHE.get(gone)) { await env.CACHE.delete(key); return reply({ error: 'DELETED' }, 410); }
  if (request.method === 'GET') {
    const saved = await env.CACHE.get(key);
    return saved ? reply(JSON.parse(saved)) : reply({ error: 'NOT_FOUND' }, 404);
  }
  if (request.method === 'DELETE') {
    if (!(await env.CACHE.get(key))) return reply({ error: 'NOT_FOUND' }, 404);
    await env.CACHE.put(gone, '1');
    await env.CACHE.delete(key);
    return reply({ ok: true });
  }
  if (request.method !== 'PUT') return reply({ error: 'Not allowed' }, 405);
  const text = await request.text();
  if (text.length > SYNC_MAX) return reply({ error: 'TOO_BIG' }, 413);
  let doc = null;
  try { doc = JSON.parse(text); } catch (e) {}
  const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!isMap(doc) || !isMap(doc.f) || !isMap(doc.l)) return reply({ error: 'BAD_DATA' }, 400);
  if (url.searchParams.get('create') === '1') {
    // Only people logged in with Spotify through Lyrigo can start a new list.
    const me = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: request.headers.get('Authorization') || '' } });
    if (!me.ok) return reply({ error: 'LOGIN' }, 401);
  } else if (!(await env.CACHE.get(key))) return reply({ error: 'NOT_FOUND' }, 404);
  await env.CACHE.put(key, JSON.stringify({ v: 1, f: doc.f, l: doc.l }), { expirationTtl: SYNC_TTL });
  return reply({ ok: true });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);

  if (url.pathname === '/api/lyrics') {
    try {
      const data = await findLyrics(url.searchParams);
      return data ? json(data) : json({}, 404);
    } catch (e) { return json({ error: 'Lyrics service unreachable' }, 502); }
  }

  if (url.pathname === '/api/sync') {
    try { return await syncApi(request, env, url); } catch (e) { return json({ error: 'Sync is busy' }, 502); }
  }

  if (url.pathname === '/api/status') return json({ hasKey: !!env.GEMINI_KEY });

  if (url.pathname === '/api/translate' && request.method === 'POST') {
    if (!env.GEMINI_KEY) return json({ error: 'NO_KEY' }, 400);
    // Only people logged in with Spotify through Lyrigo can use your translation key.
    const me = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: request.headers.get('Authorization') || '' } });
    if (!me.ok) return json({ error: 'Please connect Spotify again.' }, 401);
    const text = await request.text();
    if (text.length > 200000) return json({ error: 'Too long' }, 413);
    let body = {};
    try { body = JSON.parse(text) || {}; } catch (e) {}
    const lines = cleanLines(body.lines), mode = body.mode === 'study' ? 'study' : 'fa';
    if (!lines.length) return json({ error: 'Nothing to translate' }, 400);
    try {
      // Shared cache: lyrics translated once are instant (and free) for every Lyrigo user.
      const saveAs = await cacheKey(lines, mode);
      if (env.CACHE) {
        const hit = await env.CACHE.get(saveAs);
        if (hit) return json({ lines: JSON.parse(hit), complete: true, cached: true });
      }
      const result = await translateLines(env.GEMINI_KEY, lines, mode);
      if (env.CACHE && result.complete) {
        try { await env.CACHE.put(saveAs, JSON.stringify(result.lines)); } catch (e) {}
      }
      return json(result);
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }

  return json({ error: 'Not found' }, 404);
}
