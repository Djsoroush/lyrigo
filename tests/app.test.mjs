// The real app in a browser, with pretend Spotify and lyrics services. All songs are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const lrc = (n, word = 'line') => Array.from({ length: n }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]${word} ${i}`).join('\n');
const song = (id, name, extra) => ({ id, name, type: 'track', duration_ms: 60000, artists: [{ name: 'Demo' }], album: { name: 'A', images: [] }, ...extra });
const fa = (lines) => ({ json: { lines: lines.map((_, i) => ({ i, fa: 'ف ' + i })) } });

const browser = await chromium.launch();
test.after(() => browser.close());

async function openApp(t, opt = {}) {
  const s = { item: song('s1', 'Song one'), playing: true, ms: 5000, status: 200, token: 200, tokens: 0, polls: 0, outside: [], lyrics: () => ({ json: { syncedLyrics: lrc(8) } }), translate: fa, ...opt };
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  t.after(() => ctx.close());
  const page = await ctx.newPage(); s.page = page; s.errors = [];
  page.on('pageerror', (e) => s.errors.push(e.message));
  await ctx.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.host === 'app.test') {
      if (u.pathname === '/api/status') return r.fulfill({ json: { hasKey: true } });
      if (u.pathname === '/api/lyrics') return r.fulfill(s.lyrics(u.searchParams.get('track_name')));
      if (u.pathname === '/api/translate') return r.fulfill(s.translate(r.request().postDataJSON().lines));
      const f = path.join(PUBLIC, u.pathname === '/' || u.pathname === '/callback' ? 'index.html' : u.pathname);
      return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] }) : r.fulfill({ status: 404 });
    }
    if (!u.host.includes('fonts')) s.outside.push(u.host);
    if (u.host === 'accounts.spotify.com') {
      s.tokens++; await new Promise((z) => setTimeout(z, s.tokenDelay || 0));
      return r.fulfill(s.token === 200 ? { json: { access_token: 'a', refresh_token: 'r' + s.tokens, expires_in: 3600 } } : { status: s.token, json: { error: 'invalid_grant' } });
    }
    if (u.host === 'api.spotify.com') {
      if (u.pathname.endsWith('/player')) { s.polls++; return s.status === 200 ? r.fulfill({ json: { device: { id: 'd' }, progress_ms: s.ms, is_playing: s.playing, item: s.item } }) : r.fulfill({ status: s.status, body: '' }); }
      if (u.pathname.endsWith('/queue')) return r.fulfill({ json: { queue: [] } });
      return r.fulfill({ status: 204 });
    }
    return r.abort();
  });
  if (!opt.fresh) await page.addInitScript((expired) => {
    if (sessionStorage.ready) return; sessionStorage.ready = '1';
    Object.assign(localStorage, { lyrigo_refresh: 'r', lyrigo_access: 'a', lyrigo_expires: String(expired ? 0 : Date.now() + 3e6), lyrigo_tour: 'done' });
  }, !!opt.expired);
  await page.goto(opt.url || 'https://app.test/');
  if (!opt.fresh) { await page.waitForSelector('#splash.on'); await page.click('#splash'); }
  s.see = (id, text) => page.waitForFunction(([i, x]) => document.getElementById(i).textContent.includes(x), [id, text], { timeout: 9000 });
  s.text = (sel) => page.$eval(sel, (e) => e.textContent);
  return s;
}

test('lyrics follow the song, with Persian under each line', async (t) => {
  const s = await openApp(t);
  await s.see('lyrics', 'ف 2');
  await s.page.waitForSelector('.line.now');
  assert.match(await s.text('.line.now'), /line 2/); assert.deepEqual(s.errors, []);
});
test('Repeat on a song without lyrics does not freeze the app', async (t) => {
  const s = await openApp(t); await s.see('lyrics', 'line 0');
  s.lyrics = () => ({ json: { instrumental: true } }); s.item = song('s2', 'Instrumental'); await s.see('lyrics', 'Instrumental');
  await s.page.click('#loopBtn');
  s.lyrics = () => ({ json: { syncedLyrics: lrc(8) } }); s.item = song('s3', 'Next'); s.ms = 9000; await s.see('lyrics', 'line 0');
  await s.see('pos', '0:09'); assert.deepEqual(s.errors, []);
});
test('someone who is not on the Spotify list sees why', async (t) => {
  const s = await openApp(t, { status: 403 });
  await s.see('lyrics', 'ask the person who shared it'); assert.equal(s.polls, 1);
});
test('an ended sign-in asks to connect again and keeps the favorites', async (t) => {
  const s = await openApp(t, { expired: true, token: 400 });
  await s.see('homeNote', 'sign-in has ended'); await s.page.waitForTimeout(1500);
  assert.equal(s.tokens, 1);
});
test('the sign-in is renewed once, not many times together', async (t) => {
  const s = await openApp(t, { expired: true, tokenDelay: 2500 });
  await s.see('lyrics', 'line 0'); assert.equal(s.tokens, 1);
});
test('Lyrigo pauses when Spotify asks for it', async (t) => {
  const s = await openApp(t, { status: 429 });
  await s.page.waitForTimeout(3500); assert.equal(s.polls, 1);
});
test('a refused Spotify sign-in is explained', async (t) => {
  const s = await openApp(t, { fresh: true, url: 'https://app.test/callback?error=access_denied' });
  await s.see('homeNote', 'Spotify was not connected');
});
test('lyrics are tried again after a failure', async (t) => {
  const s = await openApp(t, { lyrics: () => ({ status: 502, json: {} }) });
  await s.see('lyrics', 'Trying again'); s.lyrics = () => ({ json: { syncedLyrics: lrc(8) } });
  await s.see('lyrics', 'line 0');
});
test('songs from your own files keep their own lyrics', async (t) => {
  const s = await openApp(t, { lyrics: (n) => ({ json: { syncedLyrics: lrc(4, 'words of ' + n) } }), item: song(null, 'A', { uri: 'spotify:local:a' }) });
  await s.see('lyrics', 'words of A'); s.item = song(null, 'B', { uri: 'spotify:local:b' }); await s.see('lyrics', 'words of B');
});
test('missing Persian lines do not say "translating" forever', async (t) => {
  const s = await openApp(t, { translate: () => ({ json: { lines: [{ i: 0, fa: 'یک' }], complete: false } }) });
  await s.see('lyrics', 'یک'); assert.equal(await s.page.locator('.fa-line.wait').count(), 0);
});
test('an old incomplete translation on the phone is repaired', async (t) => {
  const s = await openApp(t, { item: null });
  await s.page.evaluate(() => { localStorage.lyrigo_tr_s1 = JSON.stringify({ lines: [{ i: 0, fa: 'old' }] }); });
  s.item = song('s1', 'Song one'); await s.see('lyrics', 'ف 7');
});
const fill = (page) => page.evaluate(() => { for (let n = 1e6; n >= 1; n = Math.floor(n / 2)) { try { for (let i = 0; ; i++) localStorage.setItem('z' + n + '_' + i, 'x'.repeat(n)); } catch (e) {} } });
test('a full phone never claims that a song was saved', async (t) => {
  const s = await openApp(t); await s.see('lyrics', 'ف 2'); await fill(s.page);
  await s.page.click('#favBtn'); await s.see('hint', 'Not saved');
  assert.equal(await s.page.evaluate(() => localStorage.lyrigo_favs || ''), ''); assert.deepEqual(s.errors, []);
});
test('old songs make room for a new favorite', async (t) => {
  const s = await openApp(t); await s.see('lyrics', 'ف 2');
  await s.page.evaluate(() => { localStorage.lyrigo_ly_old = 'x'.repeat(5000); }); await fill(s.page);
  await s.page.click('#favBtn'); await s.see('hint', 'Saved to Favorites');
  assert.equal(await s.page.evaluate(() => JSON.parse(localStorage.lyrigo_favs)[0].id), 's1');
});
test('the demo works without Spotify and leaves real data alone', async (t) => {
  const s = await openApp(t, { fresh: true, url: 'https://app.test/?demo' });
  await s.page.click('#tourSkip'); await s.see('title', 'Nuit Étoilée'); await s.see('lyrics', 'ستارگان با من سخن می‌گویند');
  await s.page.click('#favBtn'); await s.see('hint', 'Saved to Favorites');
  await s.page.click('#nextBtn'); await s.see('title', 'Last Train Light');
  await s.page.click('.tab[data-view=vFav]'); await s.page.click('#favList .item'); await s.see('title', 'Nuit Étoilée');
  assert.deepEqual(s.outside, []); assert.deepEqual(s.errors, []);
  assert.equal(await s.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('lyrigo_')).length), 0);
});
test('the first screen offers the demo', async (t) => {
  const s = await openApp(t, { fresh: true });
  await s.page.click('text=Try the demo'); await s.page.click('#tourSkip'); await s.see('title', 'Nuit Étoilée');
});
test('the demo tour is short, shows the video feature and appears once', async (t) => {
  const s = await openApp(t, { fresh: true, url: 'https://app.test/?demo' });
  assert.equal(await s.page.locator('#tourDots i').count(), 4);
  assert.match(await s.text('#tour .slide.on'), /invented songs/); assert.doesNotMatch(await s.text('#tour .slide.on'), /Open Spotify/);
  await s.page.click('#tourNext'); await s.page.click('#tourNext'); assert.match(await s.text('#tour .slide.on'), /Turn lines into a video/);
  await s.page.click('#tourNext'); await s.page.click('#tourGo'); await s.see('title', 'Nuit Étoilée');
  await s.page.reload(); await s.page.waitForSelector('#player.on');
});
test('the demo opens the video editor with 3 lines and a sample picture', async (t) => {
  const s = await openApp(t, { fresh: true, url: 'https://app.test/?demo' });
  await s.page.click('#tourSkip'); await s.page.click('#demoMake'); await s.page.click('text=Video, in time');
  await s.page.waitForFunction(() => { const x = LyrigoClip.state(); return x && x.text && x.b - x.a === 2; });
  await s.page.getByText('Sample picture').waitFor(); assert.equal(await s.page.locator('#lcHost .page').isVisible(), false);
  await s.page.click('#lcHost [aria-label=Close]'); await s.page.waitForFunction(() => S.playing);
  await s.page.click('#demoMake'); await s.page.click('text=Photo card'); await s.page.waitForSelector('.share-img[src^=blob]');
  assert.deepEqual(s.outside, []); assert.deepEqual(s.errors, []);
});
test('the real app keeps its own tour and has no demo button', async (t) => {
  const s = await openApp(t); await s.see('lyrics', 'line 0');
  assert.equal(await s.page.locator('#demoMake').isVisible(), false);
  await s.page.evaluate(() => { runTour(); });
  assert.equal(await s.page.locator('#tourDots i').count(), 4); assert.match(await s.text('#tour .slide.on'), /Open Spotify/);
});
