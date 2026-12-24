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
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json'
};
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

/* ---------- Lyrics and translation: the same code as the online version ---------- */
const shared = import('./shared/lyrics.mjs');
async function translate(body) {
  const { cleanLines, cacheKey, translateLines } = await shared;
  const lines = cleanLines(body.lines), mode = body.mode === 'study' ? 'study' : 'fa';
  if (!lines.length) throw new Error('Nothing to translate');
  const file = path.join(CACHE, (await cacheKey(lines, mode)).replace(/:/g, '-') + '.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = await translateLines(geminiKey(), lines, mode);
  if (result.complete) fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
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
      const data = await (await shared).findLyrics(url.searchParams);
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
