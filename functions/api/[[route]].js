// Lyrigo API on Cloudflare Pages (free): /api/lyrics, /api/status, /api/translate
const UA = { 'User-Agent': 'Lyrigo/0.3 (personal learning project)' };
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-4-hydrogen'];

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function cleanTitle(t) {
  return String(t || '')
    .replace(/\s*[\(\[][^\)\]]*(feat\.|ft\.|with |remaster|version|edit|live|mono|stereo|deluxe|bonus)[^\)\]]*[\)\]]/ig, '')
    .replace(/\s+-\s+.*(remaster|version|edit|live|mix|mono|stereo|deluxe|from ).*$/i, '')
    .trim();
}
async function findLyrics(q) {
  const first = await findLyricsOnce(q);
  if (first) return first;
  const cleaned = cleanTitle(q.get('track_name'));
  if (cleaned && cleaned !== q.get('track_name')) {
    const q2 = new URLSearchParams(q);
    q2.set('track_name', cleaned);
    q2.delete('album_name');
    return findLyricsOnce(q2);
  }
  return null;
}
async function findLyricsOnce(q) {
  const params = new URLSearchParams();
  for (const k of ['track_name', 'artist_name', 'album_name', 'duration']) if (q.get(k)) params.set(k, q.get(k));
  let plainOnly = null;
  const exact = await fetch('https://lrclib.net/api/get?' + params, { headers: UA });
  if (exact.ok) {
    const data = await exact.json();
    if (data && (data.syncedLyrics || data.instrumental)) return data;
    if (data && data.plainLyrics) plainOnly = data;
  }
  const s = new URLSearchParams({ track_name: q.get('track_name') || '', artist_name: q.get('artist_name') || '' });
  const found = await fetch('https://lrclib.net/api/search?' + s, { headers: UA });
  if (!found.ok) return plainOnly;
  const list = await found.json();
  if (!Array.isArray(list) || !list.length) return plainOnly;
  const dur = Number(q.get('duration')) || 0;
  const byLength = (a, b) => Math.abs((a.duration || 0) - dur) - Math.abs((b.duration || 0) - dur);
  const close = dur ? list.filter((x) => Math.abs((x.duration || 0) - dur) <= 4) : list;
  return close.filter((x) => x.syncedLyrics).sort(byLength)[0] || plainOnly || close.sort(byLength)[0] || null;
}

function buildPrompt(title, artist, lines, mode) {
  const head = [
    'You are helping a Persian speaker learn English and French through song lyrics.',
    `Song: "${title}" by ${artist}. The lyrics are in English or French.`
  ];
  const body = mode === 'study' ? [
    'For EVERY numbered line below, pick the most useful phrase for a learner (phrasal verb, idiom, slang, or grammar point), if there is one. Always fill phrase, type, phraseFa (formal Persian meaning), note (one short English sentence) and alt (the same line said another natural way); use empty strings only when the line has nothing useful.',
    'Return ONLY valid JSON, no markdown, in exactly this shape:',
    '{"lines":[{"i":0,"phrase":"... or empty","type":"Phrasal verb|Idiom|Slang|Grammar|Expression or empty","phraseFa":"formal Persian meaning of the phrase","note":"one short English sentence explaining it","alt":"the same line said another natural way in the song\'s language"}]}',
    'Keep "i" equal to the line number. Use empty strings when a line has no useful phrase. Keep notes short.'
  ] : [
    'Translate EVERY numbered line below into natural, meaning-based FORMAL Persian (فارسی رسمی و ادبی). Translate meaning, not word-for-word; render slang with a good Persian equivalent.',
    'Return ONLY valid JSON, no markdown, in exactly this shape: {"lines":[{"i":0,"fa":"..."}]}',
    'Keep "i" equal to the line number. Be concise.'
  ];
  return [...head, ...body, '', 'Lines:', ...lines.map((t, i) => `${i}: ${t}`)].join('\n');
}
function collectText(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (typeof obj.output_text === 'string') return obj.output_text;
  const out = [];
  (function walk(v, key) {
    if (typeof v === 'string') { if (key === 'text') out.push(v); return; }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
    if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], k);
  })(obj, '');
  return out.join('');
}
function parseJson(text) {
  const clean = text.replace(/```json|```/g, '').trim();
  return JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1));
}
const SCHEMAS = {
  fa: { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, fa: { type: 'STRING' } }, required: ['i', 'fa'] } } }, required: ['lines'] },
  study: { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, phrase: { type: 'STRING' }, type: { type: 'STRING' }, phraseFa: { type: 'STRING' }, note: { type: 'STRING' }, alt: { type: 'STRING' } }, required: ['i', 'phrase', 'type', 'phraseFa', 'note', 'alt'] } } }, required: ['lines'] }
};
// Fast free-tier models first. If one is busy (503), out of free quota (429) or returns bad JSON, the next one is tried.
async function askGemini(key, prompt, mode) {
  const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': key };
  const errors = [];
  for (const [pass, model] of [...MODELS.map((m) => [1, m]), ...MODELS.slice(0, 2).map((m) => [2, m])]) {
    if (pass === 2) await new Promise((r) => setTimeout(r, 700));
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMAS[mode === 'study' ? 'study' : 'fa'], temperature: 0.3 }
        })
      });
      if (!r.ok) { errors.push(`${model} ${r.status}`); continue; }
      const parsed = parseJson(collectText(await r.json()));
      if (parsed && Array.isArray(parsed.lines) && parsed.lines.length) return parsed;
      errors.push(`${model} empty`);
    } catch (e) { errors.push(`${model} ${e.message}`); }
  }
  throw new Error('All models busy: ' + errors.join(', '));
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);

  if (url.pathname === '/api/lyrics') {
    try {
      const data = await findLyrics(url.searchParams);
      return data ? json(data) : json({}, 404);
    } catch (e) { return json({ error: 'Lyrics service unreachable' }, 502); }
  }

  if (url.pathname === '/api/status') return json({ hasKey: !!env.GEMINI_KEY });

  if (url.pathname === '/api/translate' && request.method === 'POST') {
    if (!env.GEMINI_KEY) return json({ error: 'NO_KEY' }, 400);
    // Only people logged in with Spotify through Lyrigo can use your translation key.
    const me = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: request.headers.get('Authorization') || '' } });
    if (!me.ok) return json({ error: 'Please connect Spotify again.' }, 401);
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const id = String(body.trackId || '').replace(/[^A-Za-z0-9]/g, '');
    const lines = Array.isArray(body.lines) ? body.lines.map((x) => String(x).slice(0, 300)).slice(0, 200) : [];
    if (!id || !lines.length) return json({ error: 'Nothing to translate' }, 400);
    try {
      const mode = body.mode === 'study' ? 'study' : 'fa';
      // Shared cache: a song translated once is instant (and free) for every Lyrigo user.
      const cacheKey = `${mode}:${id}:${lines.length}`;
      if (env.CACHE) {
        const hit = await env.CACHE.get(cacheKey);
        if (hit) return json({ trackId: id, lines: JSON.parse(hit), cached: true });
      }
      const parsed = await askGemini(env.GEMINI_KEY, buildPrompt(String(body.title || ''), String(body.artist || ''), lines, mode), mode);
      if (env.CACHE && parsed.lines && parsed.lines.length) {
        try { await env.CACHE.put(cacheKey, JSON.stringify(parsed.lines)); } catch (e) {}
      }
      return json({ trackId: id, lines: parsed.lines || [] });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }

  return json({ error: 'Not found' }, 404);
}
