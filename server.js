// Lyrigo — tiny local server (no installs needed).
// Run it with:  node server.js   (or double-click "Start Lyrigo.bat")
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const HOST = '127.0.0.1';
const PORT = 5173;
const ROOT = path.join(__dirname, 'public');
const CACHE = path.join(__dirname, 'cache');          // saved translations (work offline)
const KEY_FILE = path.join(__dirname, '.gemini-key');  // your Gemini key, stays on this computer
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-4-hydrogen'];                  // free-tier model shown in Google AI Studio
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json'
};
const UA = { 'User-Agent': 'Lyrigo/0.2 (personal learning project)' };
fs.mkdirSync(CACHE, { recursive: true });

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
function geminiKey() {
  try { return fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch (e) { return ''; }
}

/* ---------- Lyrics (LRCLIB) ---------- */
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
  for (const k of ['track_name', 'artist_name', 'album_name', 'duration']) {
    if (q.get(k)) params.set(k, q.get(k));
  }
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

/* ---------- Translation (Gemini, free tier) ---------- */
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
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  return JSON.parse(clean.slice(start, end + 1));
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
async function translate(body) {
  const id = String(body.trackId || '').replace(/[^A-Za-z0-9]/g, '');
  const lines = Array.isArray(body.lines) ? body.lines.map((x) => String(x).slice(0, 300)).slice(0, 200) : [];
  if (!id || !lines.length) throw new Error('Nothing to translate');
  const file = path.join(CACHE, id + (body.mode === 'study' ? '.study' : '') + '.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const mode = body.mode === 'study' ? 'study' : 'fa';
  const parsed = await askGemini(geminiKey(), buildPrompt(String(body.title || ''), String(body.artist || ''), lines, mode), mode);
  const result = { trackId: id, title: body.title, artist: body.artist, source: lines, lines: parsed.lines || [], savedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
  return result;
}

/* ---------- Device sync (local copy, in the cache folder) ---------- */
async function syncApi(req, res) {
  const code = String(req.headers['x-lyrigo-code'] || '');
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) return sendJson(res, 400, { error: 'BAD_CODE' });
  const dir = path.join(CACHE, 'sync');
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, require('crypto').createHash('sha256').update('lyrigo-sync:' + code).digest('hex'));
  const file = base + '.json', gone = base + '.gone';
  if (fs.existsSync(gone)) return sendJson(res, 410, { error: 'DELETED' });
  if (req.method === 'GET') return fs.existsSync(file) ? sendJson(res, 200, JSON.parse(fs.readFileSync(file, 'utf8'))) : sendJson(res, 404, { error: 'NOT_FOUND' });
  if (req.method === 'DELETE') { fs.writeFileSync(gone, ''); fs.rmSync(file, { force: true }); return sendJson(res, 200, { ok: true }); }
  if (req.method !== 'PUT') return sendJson(res, 405, { error: 'Not allowed' });
  const doc = await readBody(req);
  if (!doc.f || !doc.l) return sendJson(res, 400, { error: 'BAD_DATA' });
  if (!req.url.includes('create=1') && !fs.existsSync(file)) return sendJson(res, 404, { error: 'NOT_FOUND' });
  fs.writeFileSync(file, JSON.stringify({ v: 1, f: doc.f, l: doc.l }), 'utf8');
  return sendJson(res, 200, { ok: true });
}

/* ---------- Server ---------- */
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (url.pathname === '/api/lyrics') {
    try {
      const data = await findLyrics(url.searchParams);
      return data ? sendJson(res, 200, data) : sendJson(res, 404, {});
    } catch (e) {
      return sendJson(res, 502, { error: 'Lyrics service unreachable' });
    }
  }
  if (url.pathname === '/api/sync') {
    try { return await syncApi(req, res); } catch (e) { return sendJson(res, 502, { error: 'Sync is busy' }); }
  }
  if (url.pathname === '/api/status') {
    return sendJson(res, 200, { hasKey: !!geminiKey() });
  }
  if (url.pathname === '/api/key' && req.method === 'POST') {
    const body = await readBody(req);
    const key = String(body.key || '').trim();
    if (!/^[A-Za-z0-9._\-]{20,400}$/.test(key)) return sendJson(res, 400, { error: 'That does not look like a Gemini API key.' });
    fs.writeFileSync(KEY_FILE, key, 'utf8');
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === '/api/translate' && req.method === 'POST') {
    if (!geminiKey()) return sendJson(res, 400, { error: 'NO_KEY' });
    try {
      return sendJson(res, 200, await translate(await readBody(req)));
    } catch (e) {
      console.log('  Translation problem:', e.message);
      return sendJson(res, 502, { error: e.message });
    }
  }

  let p = url.pathname;
  if (p === '/' || p === '/callback') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, HOST, () => {
  const link = `http://${HOST}:${PORT}`;
  console.log(`\n  Lyrigo is running at ${link}\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (process.platform === 'win32') exec(`start "" ${link}`);
}).on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.log('\n  Lyrigo is already running in another window. Close that window first, then try again.\n');
  else console.log(e);
});
