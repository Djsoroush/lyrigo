// Lyrigo — Phase 3: works on the laptop and online (iPhone Home Screen app), with offline copies of played songs.
const REDIRECT = location.origin + '/callback';
const DEFAULT_CLIENT_ID = 'bcb898ad8aad4d15b996bf6f445d32c1'; // Lyrigo's Spotify app (public ID, not a secret)
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';
const $ = (id) => document.getElementById(id);
// Layout follows the real screen through CSS (top/bottom: 0).
// The demo keeps its own favorites and settings, apart from the real ones.
const DEMO = new URLSearchParams(location.search).has('demo');
const SAVE = DEMO ? 'lyrigodemo_' : 'lyrigo_';
const store = {
  get: (k) => localStorage.getItem(SAVE + k) || (k === 'client_id' ? DEFAULT_CLIENT_ID : null),
  // When the phone's storage is full, songs that are easy to download again make room.
  set: (k, v) => {
    for (;;) {
      try { return localStorage.setItem(SAVE + k, v); } catch (e) { if (!dropOneSong(k)) throw e; }
    }
  },
  del: (k) => localStorage.removeItem(SAVE + k)
};

// Everything saved for one song. Favorites, songs with saved lines and the song on screen are never removed.
const SONG_KEY = new RegExp('^' + SAVE + '(tr|ly|st|nolyrics|off|gl)_(.+)$');
function removableSongKeys() {
  const keep = new Set(getFavs().map((f) => f.id).concat(getMyLines().map((d) => d.track), S.trackId));
  return Object.keys(localStorage).filter((k) => { const m = k.match(SONG_KEY); return m && !keep.has(m[2]); });
}
function dropOneSong(saving) {
  const keys = removableSongKeys().filter((k) => k !== SAVE + saving);
  if (!keys.length) return false;
  const id = keys[0].match(SONG_KEY)[2];
  keys.filter((k) => k.match(SONG_KEY)[2] === id).forEach((k) => localStorage.removeItem(k));
  return true;
}

/* ---------- Spotify login (PKCE, no secret needed) ---------- */
function randomString(n) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => chars[x % chars.length]).join('');
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function login() {
  const verifier = randomString(64);
  store.set('verifier', verifier);
  const params = new URLSearchParams({
    response_type: 'code', client_id: store.get('client_id'), scope: SCOPES,
    redirect_uri: REDIRECT, code_challenge_method: 'S256', code_challenge: await challengeFor(verifier)
  });
  location.href = 'https://accounts.spotify.com/authorize?' + params;
}
async function requestToken(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params)
  });
  if (!r.ok) {
    const err = new Error('Spotify login failed (' + r.status + ')');
    try { err.code = (await r.json()).error; } catch (e) {}
    throw err;
  }
  const t = await r.json();
  store.set('access', t.access_token);
  if (t.refresh_token) store.set('refresh', t.refresh_token);
  store.set('expires', String(Date.now() + (t.expires_in - 60) * 1000));
}
async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.get('code') && !q.get('error')) return false;
  history.replaceState(null, '', '/');
  if (q.get('error')) throw new Error('Spotify was not connected');
  await requestToken({
    grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT,
    client_id: store.get('client_id'), code_verifier: store.get('verifier')
  });
  return true;
}
async function accessToken() {
  if (Date.now() > Number(store.get('expires') || 0)) {
    // Only one renewal at a time: Spotify can replace the refresh token on every use.
    if (!renewing) renewing = renewToken().finally(() => { renewing = null; });
    await renewing;
  }
  return store.get('access');
}
let renewing = null;
async function renewToken() {
  const used = store.get('refresh');
  if (!used) throw new Error('Not connected');
  try {
    await requestToken({ grant_type: 'refresh_token', refresh_token: used, client_id: store.get('client_id') });
  } catch (e) {
    if (e.code !== 'invalid_grant') throw e; // no internet or Spotify is busy: try again later
    if (store.get('refresh') !== used) return; // another open tab has just renewed it
    signedOut();
    throw e;
  }
}
// Spotify ends every sign-in after 6 months. Favorites, saved lines and songs stay on the phone.
function signedOut() {
  ['access', 'refresh', 'expires', 'verifier'].forEach((k) => store.del(k));
  closeSheet(); closeCtx(); showHome();
  $('homeNote').textContent = 'Your Spotify sign-in has ended. Connect again to continue. Your favorites and saved lines are still here.';
}
async function spotify(method, path) {
  const r = await fetch('https://api.spotify.com/v1' + path, { method, headers: { Authorization: 'Bearer ' + await accessToken() } });
  if (r.status === 401) store.set('expires', '0'); // refresh on next call
  if (r.status === 429) S.waitUntil = Date.now() + Math.max(10, Number(r.headers.get('Retry-After')) || 0) * 1000; // Spotify asks for a pause
  return r;
}

/* ---------- Playback sync ---------- */
const S = { moves: 0, waitUntil: 0, device: null, empty: 0, cardIdx: -1, trackId: null, progress: 0, at: 0, playing: false, duration: 0, lines: [], synced: false, current: -2, loop: false, loopIdx: -1, lastLoop: 0, shownPlay: null };

function position() {
  return S.progress + (S.playing ? performance.now() - S.at : 0);
}
function lyricPos() { return position() + (S.offset || 0); }
function showOffset() { $('syncLabel').textContent = S.offset ? ((S.offset > 0 ? '+' : '') + (S.offset / 1000).toFixed(1) + ' s') : 'Lyrics sync'; }
function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

let polling = false;
async function poll() {
  if (S.offline || polling || !store.get('refresh') || Date.now() < (S.waitUntil || 0)) return;
  polling = true;
  const moves = S.moves;
  try {
    const r = await spotify('GET', '/me/player?additional_types=track');
    if (r.status === 403) return notInvited();
    if (!r.ok) return;
    if (S.offline || moves !== S.moves) return; // you pressed something meanwhile: this answer is already old
    const d = r.status === 204 ? null : await r.json();
    if (!d || !d.item) {
      S.empty++;
      if (S.trackId) { S.progress = position(); S.playing = false; if (S.empty === 3) $('hint').textContent = 'Spotify isn’t playing. Press ▶ or open Spotify.'; return; }
      return idle('Nothing is playing. Play a song on Spotify.');
    }
    if (S.empty >= 3) $('hint').textContent = defaultHint();
    S.empty = 0;
    if (d.device && d.device.id) S.device = d.device.id;
    S.progress = d.progress_ms; S.at = performance.now(); S.playing = d.is_playing; S.duration = d.item.duration_ms;
    const id = trackKey(d.item);
    if (id !== S.trackId) loadTrack({ ...d.item, id });
  } catch (e) { /* offline for a moment: the clock keeps running */ } finally { polling = false; }
}
// Spotify only answers for people added to Lyrigo's list, so say it instead of waiting forever.
function notInvited() {
  S.waitUntil = Date.now() + 30000;
  if (S.trackId) return;
  setTitle('Not on the guest list yet');
  showStatus('Spotify didn’t let this account in. Lyrigo is a small private app: ask the person who shared it with you to add your Spotify email. After that, open Lyrigo again.');
}
// Songs from your own files have no Spotify ID, so their address becomes their name here.
function trackKey(item) { return item.id || 'local:' + (item.uri || item.name); }

function idle(msg) {
  if (S.trackId === null && $('lyrics').dataset.msg === msg) return;
  S.trackId = null; S.lines = []; S.playing = false;
  setTitle('Waiting for Spotify…'); $('artist').textContent = ''; $('art').removeAttribute('src'); setGlow(null);
  showStatus(msg);
}
function showStatus(msg) {
  const box = $('lyrics');
  box.dataset.msg = msg;
  box.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'status';
  div.textContent = msg;
  box.appendChild(div);
}

function parseLRC(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const words = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) out.push({ t: (Number(m[1]) * 60 + Number(m[2])) * 1000, text: words });
  }
  return out.sort((a, b) => a.t - b.t);
}

async function getLyrics(item) {
  const saved = store.get('ly_' + item.id);
  if (saved) return JSON.parse(saved);
  const q = new URLSearchParams({
    track_name: item.name, artist_name: item.artists[0].name,
    album_name: item.album ? item.album.name : '', duration: String(Math.round(item.duration_ms / 1000))
  });
  let data = null;
  try {
    const r = await fetch('/api/lyrics?' + q);
    if (r.ok) data = await r.json(); else if (r.status !== 404) return { failed: true };
  } catch (e) { return { failed: true }; } // no answer is not the same as "no lyrics"
  if (data && (data.syncedLyrics || data.plainLyrics || data.instrumental)) {
    data = { syncedLyrics: data.syncedLyrics, plainLyrics: data.plainLyrics, instrumental: data.instrumental };
    try { store.set('ly_' + item.id, JSON.stringify(data)); store.del('nolyrics_' + item.id); } catch (e) {}
    return data;
  }
  return null;
}
function linesOf(data) {
  if (!data || data.instrumental) return [];
  if (data.syncedLyrics) return parseLRC(data.syncedLyrics);
  if (data.plainLyrics) return data.plainLyrics.split('\n').map((t) => ({ t: null, text: t.trim() }));
  return [];
}

async function loadTrack(item, tries = 0) {
  const id = item.id;
  S.trackId = id; S.lines = []; S.synced = false; S.current = -2; S.scrolledTo = -1; S.offset = Number(store.get('off_' + id) || 0); showOffset(); translateSong.retried = null; S.loop = false; S.loopIdx = -1; $('loopBtn').classList.remove('on');
  setTitle(item.name);
  $('artist').textContent = item.artists.map((a) => a.name).join(', ');
  const img = item.album && item.album.images && item.album.images[item.album.images.length > 1 ? 1 : 0];
  if (img) $('art').src = img.url; else $('art').removeAttribute('src');
  glowFor(id, img ? img.url : '');
  $('dur').textContent = fmt(item.duration_ms);
  S.item = { id, name: item.name, artist: $('artist').textContent, img: img ? img.url : '', dur: item.duration_ms, album: item.album ? item.album.name : '', first: item.artists[0].name };
  showFav();
  if (!tries) showStatus('Finding lyrics…');

  const data = await getLyrics(item);
  if (S.trackId !== id) return; // song changed while loading

  if (data && data.failed) {
    if (S.offline || tries >= 5) return showStatus('Lyrigo can’t reach the lyrics library right now. Check your internet, then play the song again.');
    showStatus('Lyrigo can’t reach the lyrics library. Trying again…');
    setTimeout(() => { if (S.trackId === id && !S.lines.length) loadTrack(item, tries + 1); }, 3000 * 2 ** tries);
    return;
  }
  if (data && data.instrumental) return showStatus('♪ Instrumental — no lyrics.');
  S.lines = linesOf(data);
  S.synced = !!(data && data.syncedLyrics);
  if (!S.lines.length) return showStatus('No lyrics for this song yet. Lyrigo uses LRCLIB, a free community lyrics library, and this song isn’t in it.');
  renderLines();
}

function renderLines() {
  const box = $('lyrics');
  box.innerHTML = '';
  delete box.dataset.msg;
  const padTop = document.createElement('div'); padTop.className = 'pad-top'; box.appendChild(padTop);
  if (!S.synced) {
    const note = document.createElement('div');
    note.className = 'status';
    note.textContent = 'Only plain lyrics are available for this song (no timing).';
    box.appendChild(note);
  }
  S.lines.forEach((line, i) => {
    const b = document.createElement('button');
    b.className = 'line' + (line.text ? '' : ' gap');
    const en = document.createElement('span');
    en.className = 'en';
    en.textContent = line.text || '♪';
    const fa = document.createElement('span');
    fa.className = 'fa-line';
    fa.lang = 'fa';
    b.append(en, fa);
    b.addEventListener('click', () => {
      if (S.pressed) { S.pressed = false; return; } // a long-press opened the menu
      if (document.body.classList.contains('practice') && line.text && !b.classList.contains('shown')) { b.classList.add('shown'); return; }
      if (S.synced) { if (S.loop) S.loopIdx = i; seek(Math.max(0, line.t - (S.offset || 0))); }
    });
    if (line.text) addLongPress(b, () => lineMenu(i));
    box.appendChild(b);
    line.el = b; line.faEl = fa; line.enEl = en;
  });
  const padBottom = document.createElement('div'); padBottom.className = 'pad-bottom'; box.appendChild(padBottom);
  translateSong(S.trackId);
}

/* ---------- Persian translation ---------- */
let hasKey = false;
// A translation with missing lines is used, but asked again after a day.
function savedTranslation(key, count) {
  try {
    const saved = JSON.parse(store.get(key));
    const full = new Set(saved.lines.filter((r) => r.fa || r.phrase != null).map((r) => r.i)).size >= count;
    return { ...saved, fresh: full || Date.now() - (saved.at || 0) < 864e5 };
  } catch (e) { return null; }
}
// One quick request per new song; results are saved on the phone. Only the lyric lines are sent.
async function fetchTranslation(id, texts, mode) {
  const key = (mode === 'study' ? 'st_' : 'tr_') + id;
  const saved = savedTranslation(key, texts.length);
  if (saved && saved.fresh) return saved;
  try { return await askTranslation(key, texts, mode); } catch (e) { if (saved) return saved; throw e; }
}
async function askTranslation(key, texts, mode) {
  const r = await fetch('/api/translate', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await accessToken() },
    body: JSON.stringify({ lines: texts, mode })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'failed');
  try { store.set(key, JSON.stringify({ lines: data.lines, at: Date.now() })); } catch (e) {}
  return data;
}
function applyRows(id, idx, rows, mode) {
  if (S.trackId !== id) return;
  for (const row of rows || []) {
    const line = S.lines[idx[row.i]];
    if (!line) continue;
    line.tr = Object.assign(line.tr || {}, row);
    if (mode !== 'study' && row.fa) { line.faEl.textContent = row.fa; line.faEl.classList.remove('wait'); }
  }
}
function stopWaiting() {
  S.lines.forEach((l) => { if (l.faEl && l.faEl.classList.contains('wait')) { l.faEl.textContent = ''; l.faEl.classList.remove('wait'); } });
}
async function translateSong(id) {
  const idx = [];
  S.lines.forEach((l, i) => { if (l.text) idx.push(i); });
  if (!idx.length) return;
  if (!hasKey && !store.get('tr_' + id)) { $('hint').textContent = 'Persian translation is not set up yet.'; return; }
  const texts = idx.map((i) => S.lines[i].text);
  if (!store.get('tr_' + id)) {
    $('hint').textContent = 'Translating to Persian…';
    S.lines.forEach((l) => { if (l.text && l.faEl) { l.faEl.textContent = 'در حال ترجمه…'; l.faEl.classList.add('wait'); } });
  }
  const faJob = fetchTranslation(id, texts, 'fa').then((d) => {
    applyRows(id, idx, d.lines, 'fa');
    if (S.trackId === id) stopWaiting();
    if (S.trackId === id) $('hint').textContent = defaultHint();
    translateSong.retried = null;
    return d;
  });
  try { await faJob; } catch (e) {
    if (S.trackId !== id) return; // the song changed: the new one has its own translation
    if (!translateSong.retried) {
      translateSong.retried = id;
      $('hint').textContent = 'Translator is busy, trying again…';
      setTimeout(() => { if (S.trackId === id) translateSong(id); }, 3500);
      return;
    }
    stopWaiting();
    $('hint').textContent = 'Translation failed this time. Play the song again to retry.';
  }
  prefetchNext(id);
}

// Prepares the next song in your queue in the background, so it is ready when it starts.
let prefetchedFor = null;
S.preparing = null;
async function prefetchNext(currentId) {
  if (prefetchedFor === currentId || !hasKey || store.get('prefetch') === 'off') return;
  prefetchedFor = currentId;
  try {
    const q = await getQueue();
    const upcoming = q.filter((t) => t.id !== currentId).slice(0, 2);
    for (const next of upcoming) {
      if (store.get('tr_' + next.id)) continue;
      S.preparing = next.id; if (curView === 'vNext') renderNext();
      const found = await getLyrics(next);
      if (found && found.failed) continue;
      const lines = linesOf(found).filter((l) => l.text);
      if (lines.length) await fetchTranslation(next.id, lines.map((l) => l.text), 'fa');
      else store.set('nolyrics_' + next.id, '1');
    }
  } catch (e) {}
  S.preparing = null; if (curView === 'vNext') renderNext();
}
async function getQueue() {
  if (DEMO) return DEMO_ITEMS.filter((t) => t.id !== S.trackId);
  const r = await spotify('GET', '/me/player/queue');
  if (!r.ok) return [];
  const q = await r.json();
  return (q.queue || []).filter((t) => t && t.id && t.type === 'track');
}
/* ---------- Playback controls (Spotify Premium) ---------- */
function deviceParam(sep) { return S.device ? sep + 'device_id=' + encodeURIComponent(S.device) : ''; }
async function control(method, path) {
  S.moves++;
  try {
    const r = await spotify(method, path + deviceParam(path.includes('?') ? '&' : '?'));
    if (r.status === 404) $('hint').textContent = 'Open Spotify on your phone first, then try again.';
  } catch (e) {}
  setTimeout(poll, 350);
}
$('playBtn').addEventListener('click', () => {
  if (S.offline) { if (S.playing) { S.progress = position(); S.playing = false; } else { S.at = performance.now(); S.playing = true; } return; }
  if (S.playing) { S.progress = position(); S.playing = false; control('PUT', '/me/player/pause'); }
  else { S.at = performance.now(); S.playing = true; control('PUT', '/me/player/play'); }
});
$('nextBtn').addEventListener('click', () => DEMO ? demoStep(1) : S.offline ? offlineNote() : control('POST', '/me/player/next'));
$('prevBtn').addEventListener('click', () => DEMO ? demoStep(-1) : S.offline ? offlineNote() : control('POST', '/me/player/previous'));
const OFFLINE_HINT = 'Offline mode · tap here to exit';
function defaultHint() { return DEMO ? 'Demo song · no sound' : S.offline ? OFFLINE_HINT : ''; }
function offlineNote() { $('hint').textContent = 'Offline mode · tap here to go back to Spotify'; }
$('back5Btn').addEventListener('click', () => seek(Math.max(0, position() - 5000)));
$('loopBtn').addEventListener('click', () => {
  if (!S.synced || !S.lines.length) return flash('Repeat needs lyrics with timing.');
  S.loop = !S.loop;
  S.loopIdx = S.loop ? Math.max(0, S.current) : -1;
  $('loopBtn').classList.toggle('on', S.loop);
  $('hint').textContent = S.loop ? 'Repeating this line' : defaultHint();
});
function nudge(ms) {
  S.offset = Math.max(-5000, Math.min(5000, (S.offset || 0) + ms));
  if (S.trackId) store.set('off_' + S.trackId, String(S.offset));
  S.current = -2; S.scrolledTo = -1; showOffset();
}
$('syncMinus').addEventListener('click', () => nudge(-500));
$('syncPlus').addEventListener('click', () => nudge(500));
$('seek').addEventListener('click', (e) => {
  if (!S.duration) return;
  const box = $('seek').getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  seek(ratio * S.duration);
});
function setFa(hide) {
  document.body.classList.toggle('hide-fa', hide);
  $('faToggle').classList.toggle('on', !hide);
  store.set('hide_fa', hide ? '1' : '0');
  if (curView === 'vSet') renderSettings();
}
$('faToggle').addEventListener('click', () => setFa(!document.body.classList.contains('hide-fa')));
if (store.get('hide_fa') === '1') { document.body.classList.add('hide-fa'); $('faToggle').classList.remove('on'); }

/* ---------- Tabs: Lyrics / Up next / Favorites / Settings ---------- */
let curView = 'vLyrics';
function showView(id) {
  curView = id;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === id));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === id));
  if (id === 'vNext') renderNext();
  if (id === 'vFav') renderFavs();
  if (id === 'vSet') renderSettings();
  if (id === 'vLyrics') { S.current = -2; S.scrolledTo = -1; }
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function songRow(t, badgeText, badgeCls, extra) {
  const row = el('div', 'item');
  if (t.img) { const im = el('img'); im.src = t.img; im.alt = ''; row.appendChild(im); } else row.appendChild(el('div', 'ph'));
  const txt = el('div', 'txt'); txt.append(el('div', 't', t.name), el('div', 'a', t.artist)); row.appendChild(txt);
  if (badgeText) row.appendChild(el('span', 'badge ' + badgeCls, badgeText));
  if (extra) row.appendChild(extra);
  return row;
}
function plain(t) { const img = t.album && t.album.images && t.album.images[t.album.images.length > 1 ? 1 : 0]; return { id: t.id, name: t.name, artist: t.artists.map((a) => a.name).join(', '), img: img ? img.url : '', dur: t.duration_ms, album: t.album ? t.album.name : '', first: t.artists[0].name }; }

/* Up next */
let nextToken = 0;
async function renderNext() {
  const box = $('nextList');
  const token = ++nextToken;
  if (!box.children.length) box.appendChild(el('div', 'empty', 'Loading your queue…'));
  let q = [];
  try { q = await getQueue(); } catch (e) { if (token === nextToken) { box.innerHTML = ''; box.appendChild(el('div', 'empty', 'You’re offline. Up next needs internet.')); } return; }
  if (token !== nextToken) return;
  box.innerHTML = '';
  if (S.item) { const now = songRow(S.item, 'Now playing', 'ok'); now.classList.add('now'); box.appendChild(now); }
  const list = q.filter((t) => !S.item || t.id !== S.item.id).slice(0, 10);
  if (!list.length) { box.appendChild(el('div', 'empty', 'Your Spotify queue is empty.')); return; }
  box.appendChild(el('h3', null, 'Queue'));
  for (const t of list) {
    let b = ['Not ready yet', 'no'];
    if (store.get('tr_' + t.id)) b = ['Ready ✓', 'ok'];
    else if (S.preparing === t.id) b = ['Preparing…', 'wait'];
    else if (store.get('nolyrics_' + t.id)) b = ['No lyrics', 'no'];
    box.appendChild(songRow(plain(t), b[0], b[1]));
  }
}

/* Favorites */
function getFavs() { try { return JSON.parse(store.get('favs') || '[]'); } catch (e) { return []; } }
const STORAGE_FULL = 'Not saved: this phone’s storage for Lyrigo is full.';
function saveFavs(f) { const old = getFavs(); store.set('favs', JSON.stringify(f)); noteChange('f', old, f); }
function isFav(id) { return getFavs().some((f) => f.id === id); }
function showFav() {
  const on = !!(S.item && isFav(S.item.id));
  $('favBtn').classList.toggle('fav-on', on);
  $('favPath').setAttribute('fill', on ? 'currentColor' : 'none');
}
$('favBtn').addEventListener('click', () => {
  if (!S.item) return;
  let f = getFavs();
  const removing = isFav(S.item.id);
  if (removing) f = f.filter((x) => x.id !== S.item.id);
  else f.unshift(S.item);
  try { saveFavs(f); if (!removing) flash('Saved to Favorites ♥'); } catch (e) { flash(STORAGE_FULL); }
  showFav();
  if (curView === 'vFav') renderFavs();
});
let favTab = 'songs';
function renderFavs() {
  markSeg('segFav', favTab);
  $('favSongs').style.display = favTab === 'songs' ? '' : 'none';
  $('favLines').style.display = favTab === 'lines' ? '' : 'none';
  if (favTab === 'lines') return renderLines2();
  const box = $('favList'); box.innerHTML = '';
  const f = getFavs();
  $('favActions').style.display = f.length ? '' : 'none';
  if (!f.length) { box.appendChild(el('div', 'empty', 'No favorites yet. Tap ♥ next to a song’s name to save it.')); return; }
  for (const fav of f) {
    const ready = !!store.get('tr_' + fav.id);
    const rm = el('button', 'icon-btn'); rm.setAttribute('aria-label', 'Remove from Favorites'); rm.textContent = '✕';
    rm.addEventListener('click', (e) => { e.stopPropagation(); saveFavs(getFavs().filter((x) => x.id !== fav.id)); showFav(); renderFavs(); });
    const row = songRow(fav, ready ? 'Offline ✓' : '', 'ok', rm);
    tagColour(row, fav.id, fav.img);
    row.setAttribute('role', 'button'); row.tabIndex = 0;
    row.addEventListener('click', () => playFavorite(fav));
    box.appendChild(row);
  }
}
document.querySelectorAll('#segFav button').forEach((b) => b.addEventListener('click', () => { favTab = b.dataset.v; renderFavs(); }));

/* Favorites → Spotify: play a song (or a list), wake the phone if needed, otherwise offer a way out */
async function putPlay(body, device) {
  const r = await fetch('https://api.spotify.com/v1/me/player/play' + (device ? '?device_id=' + encodeURIComponent(device) : ''), {
    method: 'PUT', headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return r.status;
}
async function playOnSpotify(body) {
  if (!navigator.onLine) return 'offline';
  try {
    let st = await putPlay(body, S.device);
    if (st === 200 || st === 202 || st === 204) return 'ok';
    if (st === 403) return 'premium';
    // No active device: find the phone (or any device) in Spotify's list and send it there.
    const r = await spotify('GET', '/me/player/devices');
    if (r.ok) {
      const list = ((await r.json()).devices || []).filter((d) => !d.is_restricted);
      const pick = list.find((d) => d.type === 'Smartphone') || list.find((d) => d.is_active) || list[0];
      if (pick) {
        st = await putPlay(body, pick.id);
        if (st === 200 || st === 202 || st === 204) { S.device = pick.id; return 'ok'; }
      }
    }
    return 'nodevice';
  } catch (e) { return 'offline'; }
}
async function playFavorite(fav, positionMs) {
  if (DEMO) return playDemo(fav.id, positionMs);
  $('hint').textContent = 'Opening on Spotify…';
  const body = { uris: ['spotify:track:' + fav.id] };
  if (positionMs) body.position_ms = Math.max(0, Math.round(positionMs));
  const res = await playOnSpotify(body);
  $('hint').textContent = defaultHint();
  if (res === 'ok') { exitOffline(false); showView('vLyrics'); setTimeout(poll, 600); return; }
  if (res === 'offline') return openOffline(fav);
  spotifySheet(fav, res);
}
async function playList(shuffle) {
  let f = getFavs().slice(0, 100);
  if (!f.length) return;
  if (DEMO) return playDemo(f[shuffle ? Math.floor(Math.random() * f.length) : 0].id);
  if (shuffle) for (let i = f.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [f[i], f[j]] = [f[j], f[i]]; }
  $('hint').textContent = 'Opening on Spotify…';
  const res = await playOnSpotify({ uris: f.map((x) => 'spotify:track:' + x.id) });
  $('hint').textContent = defaultHint();
  if (res === 'ok') { exitOffline(false); showView('vLyrics'); setTimeout(poll, 600); return; }
  if (res === 'offline') return openOffline(f[0]);
  spotifySheet(f[0], res);
}
$('playAll').addEventListener('click', () => playList(false));
$('shuffleAll').addEventListener('click', () => playList(true));
function spotifySheet(fav, why) {
  const c = openSheet();
  c.append(el('div', 'title2', why === 'premium' ? 'Spotify Premium is needed' : 'Spotify isn’t open right now'));
  c.append(el('div', 'small', why === 'premium'
    ? 'Only Premium accounts can be played from another app. You can still open the song in Spotify yourself.'
    : 'Open the song in Spotify and press play. Lyrigo will follow along automatically.'));
  const open = el('a', 'act primary2', 'Open in Spotify'); open.href = 'spotify:track:' + fav.id;
  open.addEventListener('click', () => { closeSheet(); setTimeout(() => { exitOffline(false); showView('vLyrics'); poll(); }, 1500); });
  const off = el('button', 'act', '📖  Read lyrics offline'); off.addEventListener('click', () => { closeSheet(); openOffline(fav); });
  const no = el('button', 'act cancel', 'Cancel'); no.addEventListener('click', closeSheet);
  c.append(open, off, no);
}

/* ---------- Sheet (small panel from the bottom) ---------- */
function openSheet() {
  const c = $('sheetCard'); c.innerHTML = '';
  c.appendChild(el('div', 'grab'));
  $('sheet').classList.add('on');
  $('sheet').dataset.armed = '0';
  return c;
}
function closeSheet() { $('sheet').classList.remove('on'); }
$('sheet').addEventListener('pointerdown', () => { $('sheet').dataset.armed = '1'; });
$('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' && $('sheet').dataset.armed === '1') closeSheet(); });

/* ---------- Long-press a line: Save / Share ---------- */
function addLongPress(node, fn) {
  let t = null, x = 0, y = 0;
  const cancel = () => { clearTimeout(t); t = null; node.classList.remove('held'); };
  node.addEventListener('pointerdown', (e) => {
    x = e.clientX; y = e.clientY; node.classList.add('held');
    t = setTimeout(() => { t = null; node.classList.remove('held'); S.pressed = true; setTimeout(() => { S.pressed = false; }, 900); if (navigator.vibrate) navigator.vibrate(15); fn(); }, 480);
  });
  node.addEventListener('pointermove', (e) => { if (t && (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10)) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => node.addEventListener(ev, () => { if (t) cancel(); }));
  node.addEventListener('contextmenu', (e) => e.preventDefault());
}
// Removes parts in ( ) such as background vocals "(oh-oh)"; keeps the text if nothing else is left.
function clean(t) {
  if (!t) return '';
  const c = t.replace(/\s*[(（][^)）]*[)）]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return c || t.trim();
}
function lineData(i) {
  const l = S.lines[i];
  return { track: S.item.id, t: S.synced ? l.t : null, en: clean(l.text), fa: clean((l.tr && l.tr.fa) || ''), name: S.item.name, artist: S.item.artist, img: S.item.img, dur: S.item.dur, album: S.item.album, first: S.item.first };
}
function getMyLines() { try { return JSON.parse(store.get('mylines') || '[]'); } catch (e) { return []; } }
function saveMyLines(a) { const old = getMyLines(); store.set('mylines', JSON.stringify(a)); noteChange('l', old, a); }
const ICON_STAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>';
const ICON_STAR_ON = ICON_STAR.replace('fill="none"', 'fill="currentColor"');
const ICON_SHARE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
const ICON_VIDEO = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="12" height="12" rx="3"/><path d="M15 11l6-3.5v9L15 13"/></svg>';
function isSaved(d) { return getMyLines().some((x) => x.track === d.track && clean(x.en) === d.en); }
function lineMenu(i) {
  if (!S.item) return;
  const d = lineData(i), line = S.lines[i];
  const ov = $('ctx'); ov.innerHTML = ''; ov.dataset.armed = '0';
  const card = el('div', 'ctx-card'); card.append(el('div', 'c-en', d.en));
  if (d.fa && !document.body.classList.contains('hide-fa')) { const f = el('div', 'c-fa fa', d.fa); f.lang = 'fa'; card.append(f); }
  const menu = el('div', 'ctx-menu');
  const saved = isSaved(d);
  const save = el('button'); save.innerHTML = '<span></span>' + (saved ? ICON_STAR_ON : ICON_STAR); save.firstChild.textContent = saved ? 'Saved in My lines' : 'Save line';
  save.addEventListener('click', () => {
    closeCtx();
    if (!saved) { const a = getMyLines(); a.unshift(Object.assign({}, d, { at: Date.now() })); try { saveMyLines(a); } catch (e) { return flash(STORAGE_FULL); } }
    flash(saved ? 'Already in My lines' : 'Saved to My lines ★');
  });
  const share = el('button'); share.innerHTML = '<span>Share as image</span>' + ICON_SHARE;
  share.addEventListener('click', () => { closeCtx(); shareLine(d); });
  const video = el('button'); video.innerHTML = '<span>Make a video</span>' + ICON_VIDEO;
  video.addEventListener('click', () => { closeCtx(); shareVideo(d); });
  menu.append(save, share, video);
  ov.append(card, menu); ov.classList.add('on');
  // Put the card where the line is, and the menu under it (or above, near the bottom of the screen)
  const r = line.el.getBoundingClientRect(), ch = card.offsetHeight, mh = menu.offsetHeight, H = window.innerHeight;
  let top = Math.max(70, Math.min(r.top, H - ch - mh - 40));
  card.style.top = top + 'px';
  menu.style.top = (top + ch + 10) + 'px';
}
function closeCtx() { $('ctx').classList.remove('on'); }
$('ctx').addEventListener('pointerdown', () => { $('ctx').dataset.armed = '1'; });
$('ctx').addEventListener('click', (e) => { if (e.target.id === 'ctx' && $('ctx').dataset.armed === '1') closeCtx(); });
function flash(msg) { $('hint').textContent = msg; setTimeout(() => { if ($('hint').textContent === msg) $('hint').textContent = defaultHint(); }, 2200); }
function renderLines2() {
  const box = $('lineList'); box.innerHTML = '';
  const a = getMyLines();
  if (!a.length) { box.appendChild(el('div', 'empty', 'No saved lines yet. While a song plays, hold any line for a moment and choose “Save line”.')); return; }
  for (const d of a) {
    const row = el('div', 'mline'); row.setAttribute('role', 'button'); row.tabIndex = 0;
    const txt = el('div', 'txt'); txt.append(el('div', 'en2', clean(d.en)));
    if (d.fa) { const f = el('div', 'fa2 fa', clean(d.fa)); f.lang = 'fa'; txt.append(f); }
    tagColour(row, d.track, d.img);
    txt.append(el('div', 'src', d.name + ' · ' + d.artist));
    const sh = el('button', 'icon-btn', '↗'); sh.setAttribute('aria-label', 'Share as image');
    sh.addEventListener('click', (e) => { e.stopPropagation(); shareLine(d); });
    const rm = el('button', 'icon-btn', '✕'); rm.setAttribute('aria-label', 'Remove this line');
    rm.addEventListener('click', (e) => { e.stopPropagation(); saveMyLines(getMyLines().filter((x) => !(x.track === d.track && x.en === d.en && x.at === d.at))); renderLines2(); });
    row.append(txt, sh, rm);
    row.addEventListener('click', () => playFavorite({ id: d.track, name: d.name, artist: d.artist, img: d.img, dur: d.dur, album: d.album, first: d.first }, d.t != null ? d.t - Number(store.get('off_' + d.track) || 0) - 300 : 0));
    box.appendChild(row);
  }
}

/* ---------- Share a line as an image: 2 designs, Original / + Persian, 1–3 lines ---------- */
function loadImg(src, cors) {
  return new Promise((ok) => { const im = new Image(); if (cors) im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });
}
function wrapText(ctx, text, maxW) {
  const words = text.split(/\s+/), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  return lines;
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function fitLine(ctx, text, maxW) { if (ctx.measureText(text).width <= maxW) return text; let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1); return t + '…'; }
// All lyric lines of a saved song (with Persian), read from the phone
function songLines(track) {
  try {
    const lines = linesOf(JSON.parse(store.get('ly_' + track) || 'null')).filter((l) => l.text);
    const tr = JSON.parse(store.get('tr_' + track) || 'null'); const fa = {};
    ((tr && tr.lines) || []).forEach((r) => { fa[r.i] = r.fa; });
    return lines.map((l, k) => ({ en: clean(l.text), fa: clean(fa[k] || '') })).filter((x) => x.en);
  } catch (e) { return []; }
}
// The same lines with their times, for the video editor.
function videoLines(track, dur) {
  try {
    const all = linesOf(JSON.parse(store.get('ly_' + track) || 'null')), tr = JSON.parse(store.get('tr_' + track) || 'null'), fa = {};
    ((tr && tr.lines) || []).forEach((r) => { fa[r.i] = r.fa; });
    let k = -1;
    return all.map((l, i) => {
      if (!l.text) return null;
      k++; const next = all[i + 1];
      return { en: clean(l.text), fa: clean(fa[k] || ''), t: l.t, end: l.t == null ? null : next ? next.t : dur || null };
    }).filter((x) => x && x.en);
  } catch (e) { return []; }
}
function shareVideo(d, index, to) {
  const list = videoLines(d.track, d.dur), en = clean(d.en);
  let at = index != null && list[index] && list[index].en === en ? index : list.findIndex((x) => x.en === en && x.t === d.t); if (at < 0) at = list.findIndex((x) => x.en === en);
  if (at < 0) { list.unshift({ en, fa: clean(d.fa || ''), t: null, end: null }); at = 0; }
  const opts = { lines: list, at, title: d.name, artist: d.artist, offset: Number(store.get('off_' + d.track) || 0) };
  if (to) opts.to = to;
  if (DEMO) return demoVideo(opts);
  LyrigoClip.open(opts);
}
const SHARE = {};
async function makeShareImage(o) {
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  try { await Promise.all([document.fonts.load('700 64px Inter'), document.fonts.load('800 64px Inter'), document.fonts.load('500 40px Inter'), document.fonts.load('500 50px Vazirmatn')]); } catch (e) {}
  const col = (store.get('gl_' + o.track) || '91,62,140').split(',').map(Number);
  const X = 96, TW = W - 2 * X;
  const cover = o.img ? await loadImg(o.img, true) : null;
  const mark = await loadImg('/icons/mark.svg', false);
  // Each lyric line is followed by its own Persian: text + translation, text + translation
  const center = o.design === 1;
  const GAP_FA = 18, GAP_LINE = 56; // space before a translation, and between two lyric lines
  let es = 72, fs = 52, groups, textH;
  for (;;) {
    groups = o.lines.map((l) => {
      ctx.font = `${center ? 800 : 700} ${es}px Inter, sans-serif`; const en = wrapText(ctx, l.en, TW);
      ctx.font = `500 ${fs}px Vazirmatn, sans-serif`; const fa = o.fa && l.fa ? wrapText(ctx, l.fa, TW) : [];
      return { en, fa };
    });
    textH = groups.reduce((h, g, k) => h + g.en.length * es * 1.28 + (g.fa.length ? GAP_FA + g.fa.length * fs * 1.55 : 0) + (k ? GAP_LINE : 0), 0);
    if (textH < 900 || es <= 46) break;
    es -= 6; fs -= 4;
  }
  const drawText = (y, align) => {
    ctx.textBaseline = 'alphabetic';
    groups.forEach((g, k) => {
      if (k) y += GAP_LINE;
      ctx.font = `${center ? 800 : 700} ${es}px Inter, sans-serif`; ctx.fillStyle = '#FFFFFF'; ctx.direction = 'ltr'; ctx.textAlign = align;
      const x = align === 'center' ? W / 2 : X;
      for (const ln of g.en) { y += es; ctx.fillText(ln, x, y); y += es * 0.28; }
      if (g.fa.length) {
        y += GAP_FA; ctx.font = `500 ${fs}px Vazirmatn, sans-serif`; ctx.fillStyle = center ? '#FFE2A6' : '#F2B33D'; ctx.direction = 'rtl'; ctx.textAlign = align === 'center' ? 'center' : 'right';
        const fx = align === 'center' ? W / 2 : W - X;
        for (const ln of g.fa) { y += fs * 1.1; ctx.fillText(ln, fx, y); y += fs * 0.45; }
      }
    });
    ctx.direction = 'ltr';
  };
  const drawCover = (x, y, s, r) => { ctx.save(); roundRect(ctx, x, y, s, s, r); ctx.clip(); if (cover) ctx.drawImage(cover, x, y, s, s); else { ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(x, y, s, s); } ctx.restore(); };
  const drawBrand = (x, y, centered) => {
    ctx.font = '700 56px Inter, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const w = 88 + 24 + ctx.measureText('Lyrigo').width; const sx = centered ? (W - w) / 2 : x;
    if (mark) ctx.drawImage(mark, sx, y, 88, 88);
    ctx.fillStyle = '#FFFFFF'; ctx.fillText('Lyri', sx + 112, y + 46);
    ctx.fillStyle = '#F2B33D'; ctx.fillText('go', sx + 112 + ctx.measureText('Lyri').width, y + 46);
  };
  const songInfo = (x, y, maxW, big) => {
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.direction = 'ltr';
    ctx.font = `700 ${big ? 46 : 38}px Inter, sans-serif`; ctx.fillStyle = '#FFFFFF'; ctx.fillText(fitLine(ctx, o.name, maxW), x, y);
    ctx.font = `500 ${big ? 36 : 30}px Inter, sans-serif`; ctx.fillStyle = 'rgba(237,237,242,.72)'; ctx.fillText(fitLine(ctx, o.artist, maxW), x, y + (big ? 52 : 44));
  };
  if (!center) {
    // Design 1 · Cover card
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgb(${col})`); g.addColorStop(0.55, '#15171f'); g.addColorStop(1, '#101218');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    drawCover(X, 170, 200, 24);
    songInfo(X + 236, 170 + 92, W - X - (X + 236), true);
    drawText(Math.max(470, (H - textH) / 2 - 60), 'left');
    drawBrand(X, H - 220, false);
  } else {
    // Design 2 · Big quote
    ctx.fillStyle = `rgb(${col})`; ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(255,255,255,.06)'); g.addColorStop(1, 'rgba(0,0,0,.35)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const top = Math.max(300, (H - textH) / 2 - 140);
    ctx.font = '800 260px Inter, Georgia, serif'; ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('“', W / 2, top + 30);
    drawText(top + 70, 'center');
    // song tag
    const ty = H - 420; ctx.fillStyle = 'rgba(0,0,0,.28)'; roundRect(ctx, X, ty, TW, 168, 28); ctx.fill();
    drawCover(X + 24, ty + 24, 120, 18);
    songInfo(X + 168, ty + 78, TW - 196, false);
    drawBrand(0, H - 200, true);
  }
  return new Promise((ok) => c.toBlob((b) => ok(b), 'image/png'));
}
function shareLine(d) {
  const all = songLines(d.track);
  const list = all.length ? all : [{ en: d.en, fa: d.fa }];
  let at = list.findIndex((x) => x.en === clean(d.en)); if (at < 0) { list.unshift({ en: d.en, fa: d.fa }); at = 0; }
  Object.assign(SHARE, { d, list, a: at, b: at, design: SHARE.design || 0, fa: SHARE.fa !== undefined ? SHARE.fa : true, file: null, token: 0 });
  drawShareSheet();
}
function drawShareSheet() {
  const c = openSheet();
  const stage = el('div', 'share-stage');
  const prev = el('button', 'nav-arrow', '‹'), next = el('button', 'nav-arrow', '›');
  prev.setAttribute('aria-label', 'Previous design'); next.setAttribute('aria-label', 'Next design');
  const im = el('img', 'share-img'); im.alt = 'Lyric card';
  stage.append(prev, im, next);
  const dots = el('div', 'dots'); dots.append(el('i'), el('i'));
  const chips = el('div', 'chips');
  const cOrig = el('button', 'chip', 'Original'), cFa = el('button', 'chip', 'Original + فا');
  const n = SHARE.b - SHARE.a + 1;
  const cLines = el('button', 'chip', (n === 1 ? '1 line' : n + ' lines') + ' ✎');
  chips.append(cOrig, cFa, cLines);
  const go = el('button', 'act primary2', 'Share');
  const no = el('button', 'act cancel', 'Close');
  const vid = el('button', 'act', 'Make a video instead'); vid.style.justifyContent = 'center';
  vid.addEventListener('click', () => { const l = SHARE.list[SHARE.a], i = SHARE.a; closeSheet(); shareVideo(Object.assign({}, SHARE.d, { en: l.en, fa: l.fa }), i); });
  c.append(stage, dots, chips, go, vid, no);
  const setDesign = (v) => { SHARE.design = (v + 2) % 2; refresh(); };
  prev.addEventListener('click', () => setDesign(SHARE.design - 1));
  next.addEventListener('click', () => setDesign(SHARE.design + 1));
  let sx = null;
  stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) setDesign(SHARE.design + (dx < 0 ? 1 : -1)); sx = null; });
  cOrig.addEventListener('click', () => { SHARE.fa = false; refresh(); });
  cFa.addEventListener('click', () => { SHARE.fa = true; refresh(); });
  cLines.addEventListener('click', pickLines);
  no.addEventListener('click', closeSheet);
  go.addEventListener('click', async () => {
    if (!SHARE.file) return;
    if (navigator.canShare && navigator.canShare({ files: [SHARE.file] })) { try { await navigator.share({ files: [SHARE.file] }); closeSheet(); } catch (e) {} }
    else { const a = document.createElement('a'); a.href = im.src; a.download = 'lyrigo-line.png'; a.click(); }
  });
  const hasFa = SHARE.list.slice(SHARE.a, SHARE.b + 1).some((l) => l.fa);
  if (!hasFa) cFa.style.display = 'none';
  async function refresh() {
    [...dots.children].forEach((x, i) => x.classList.toggle('on', i === SHARE.design));
    cOrig.classList.toggle('on', !SHARE.fa || !hasFa); cFa.classList.toggle('on', SHARE.fa && hasFa);
    go.disabled = true; go.style.opacity = '.6'; im.style.opacity = '.55';
    const token = ++SHARE.token, d = SHARE.d;
    const blob = await makeShareImage({ design: SHARE.design, fa: SHARE.fa && hasFa, lines: SHARE.list.slice(SHARE.a, SHARE.b + 1), track: d.track, img: d.img, name: d.name, artist: d.artist });
    if (token !== SHARE.token || !blob) return;
    if (im.src) URL.revokeObjectURL(im.src);
    im.src = URL.createObjectURL(blob); im.style.opacity = '1';
    SHARE.file = new File([blob], 'lyrigo-line.png', { type: 'image/png' });
    go.disabled = false; go.style.opacity = '1';
  }
  refresh();
}
// Pick 1–3 lines that are next to each other
function pickLines() {
  const c = openSheet();
  c.append(el('div', 'title2', 'Choose lines'), el('div', 'small', 'Pick up to 3 lines next to each other.'));
  const box = el('div', 'pick-list'); c.append(box);
  const info = el('div', 'small'); info.style.textAlign = 'center'; info.style.color = 'var(--amber)';
  const done = el('button', 'act primary2', 'Done'); c.append(info, done);
  const draw = () => {
    box.innerHTML = '';
    SHARE.list.forEach((l, i) => {
      const on = i >= SHARE.a && i <= SHARE.b;
      const b = el('button', 'pick' + (on ? ' on' : ''));
      b.append(el('span', 'n', on ? String(i - SHARE.a + 1) : ''), el('span', null, l.en));
      b.addEventListener('click', () => {
        const { a, b: e } = SHARE, size = e - a + 1;
        if (i >= a && i <= e) { if (size > 1) { if (i === a) SHARE.a++; else if (i === e) SHARE.b--; else { SHARE.a = SHARE.b = i; } } }
        else if ((i === a - 1 || i === e + 1) && size < 3) { SHARE.a = Math.min(a, i); SHARE.b = Math.max(e, i); }
        else { SHARE.a = SHARE.b = i; }
        draw();
      });
      box.appendChild(b);
    });
    const n = SHARE.b - SHARE.a + 1; info.textContent = n + ' of 3 selected';
  };
  draw();
  const first = box.children[SHARE.a]; if (first) setTimeout(() => first.scrollIntoView({ block: 'center' }), 30);
  done.addEventListener('click', drawShareSheet);
}

/* ---------- Cover-colour glow ---------- */
function setGlow(rgb) {
  const g = $('glow');
  if (!rgb) { g.classList.remove('on'); return; }
  g.style.background = `radial-gradient(130% 62% at 25% 0%, rgba(${rgb},.78) 0%, rgba(${rgb},.30) 42%, rgba(16,18,24,0) 78%)`;
  g.classList.add('on');
}
function tune(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s2 = 0; const l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s2 = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  s2 = Math.min(.75, Math.max(.35, s2)); const L = .38;
  const q = L < .5 ? L * (1 + s2) : L + s2 - L * s2, p = 2 * L - q;
  const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255)).join(',');
}
async function colorOf(id, url) {
  const saved = store.get('gl_' + id);
  if (saved) return saved;
  if (!url) return null;
  const im = await loadImg(url, true);
  if (!im) return null;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 24;
    const ctx = c.getContext('2d'); ctx.drawImage(im, 0, 0, 24, 24);
    const px = ctx.getImageData(0, 0, 24, 24).data;
    let R = 0, G = 0, B = 0, W = 0;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const w = (mx - mn) / 255 + 0.05; if (mx < 25 || mn > 235) continue;
      R += r * w; G += g * w; B += b * w; W += w;
    }
    const rgb = W ? tune(R / W, G / W, B / W) : '60,64,80';
    try { store.set('gl_' + id, rgb); } catch (e) {}
    return rgb;
  } catch (e) { return null; } // cover can't be read
}
async function glowFor(id, url) {
  const saved = store.get('gl_' + id);
  if (saved) return setGlow(saved);
  setGlow(null);
  const rgb = await colorOf(id, url);
  if (rgb && S.trackId === id) setGlow(rgb);
}
// Favorites / My lines: a thin stripe on the left in the song's own colour (no shadow)
function stripe(rgb) { return 'rgb(' + rgb.split(',').map((v) => Math.round(Number(v) + (255 - Number(v)) * 0.3)).join(',') + ')'; }
function tagColour(row, id, url) {
  row.style.borderLeft = '4px solid #2C3140';
  colorOf(id, url).then((rgb) => { if (rgb) row.style.borderLeftColor = stripe(rgb); });
}

/* ---------- Title: long names slide to show the rest ---------- */
function setTitle(text) {
  const t = $('title'); t.classList.remove('slide'); t.innerHTML = '';
  const sp = document.createElement('span'); sp.textContent = text; t.appendChild(sp);
  requestAnimationFrame(fitTitle);
}
function fitTitle() {
  const t = $('title'), sp = t.firstChild; if (!sp) return;
  t.classList.remove('slide');
  const extra = sp.scrollWidth - t.clientWidth;
  if (extra > 4) { t.style.setProperty('--shift', -(extra + 8) + 'px'); t.style.setProperty('--dur', Math.max(8, 5 + extra / 25).toFixed(1) + 's'); t.classList.add('slide'); }
}
window.addEventListener('resize', fitTitle);

/* ---------- Auto-scroll pauses while you touch the lyrics ---------- */
function scrollHeld() { return S.touching || performance.now() < (S.holdUntil || 0); }
(function () {
  const box = $('lyrics');
  box.addEventListener('touchstart', () => { S.touching = true; }, { passive: true });
  const release = () => { S.touching = false; S.holdUntil = performance.now() + 6000; if (S.manual) S.scrolledTo = -1; };
  box.addEventListener('touchend', release, { passive: true });
  box.addEventListener('touchcancel', release, { passive: true });
  box.addEventListener('wheel', () => { S.holdUntil = performance.now() + 6000; S.manual = true; S.scrolledTo = -1; $('backNow').classList.add('on'); }, { passive: true });
  box.addEventListener('scroll', () => { if (S.touching && !S.manual) { S.manual = true; $('backNow').classList.add('on'); } }, { passive: true });
  $('backNow').addEventListener('click', () => { S.touching = false; S.holdUntil = 0; S.scrolledTo = -1; });
})();

// Offline mode: shows a saved song with its own timer when Spotify can't be reached.
function openOffline(fav) {
  S.offline = true;
  showView('vLyrics');
  loadTrack({ id: fav.id, name: fav.name, duration_ms: fav.dur, artists: [{ name: fav.first || fav.artist }], album: { name: fav.album || '', images: fav.img ? [{ url: fav.img }] : [] } });
  $('artist').textContent = fav.artist;
  S.progress = 0; S.at = performance.now(); S.playing = false; S.duration = fav.dur;
  $('hint').textContent = OFFLINE_HINT;
}
function exitOffline(restart) {
  if (!S.offline) return;
  S.offline = false; S.trackId = null;
  if (restart !== false) poll();
}
$('hint').addEventListener('click', () => { if (S.offline && !DEMO) { exitOffline(); $('hint').textContent = ''; } });

/* Settings */
function savedCount() { let n = 0; for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i).startsWith(SAVE + 'tr_')) n++; return n; }
function markSeg(id, v) { document.querySelectorAll('#' + id + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
function applySize(v) { document.body.classList.remove('ts-s', 'ts-l'); if (v === 's' || v === 'l') document.body.classList.add('ts-' + v); }
function renderSettings() {
  markSeg('segFa', document.body.classList.contains('hide-fa') ? 'hide' : 'show');
  markSeg('segSize', store.get('size') || 'm');
  markSeg('segPre', store.get('prefetch') === 'off' ? 'off' : 'on');
  markSeg('segFill', fillOn ? 'on' : 'off');
  markSeg('segPractice', store.get('practice') === 'on' ? 'on' : 'off');
  $('syncInfo').textContent = S.offset ? 'Shifted ' + (S.offset > 0 ? '+' : '') + (S.offset / 1000).toFixed(1) + ' s' : 'No adjustment';
  renderSync();
  const n = savedCount();
  $('storeInfo').textContent = n + (n === 1 ? ' song' : ' songs') + ' with Persian saved · favorites and saved lines are always kept';
}
document.querySelectorAll('#segFa button').forEach((b) => b.addEventListener('click', () => setFa(b.dataset.v === 'hide')));
document.querySelectorAll('#segSize button').forEach((b) => b.addEventListener('click', () => { store.set('size', b.dataset.v); applySize(b.dataset.v); S.current = -2; renderSettings(); }));
document.querySelectorAll('#segPre button').forEach((b) => b.addEventListener('click', () => { store.set('prefetch', b.dataset.v); renderSettings(); }));
$('syncReset').addEventListener('click', () => { S.offset = 0; if (S.trackId) store.del('off_' + S.trackId); showOffset(); S.current = -2; renderSettings(); });
$('clearCache').addEventListener('click', () => {
  removableSongKeys().forEach((k) => localStorage.removeItem(k));
  renderSettings();
});
$('logout').addEventListener('click', () => {
  if (!DEMO) ['access', 'refresh', 'expires', 'verifier'].forEach((k) => store.del(k));
  location.href = '/';
});
applySize(store.get('size') || 'm');
let fillOn = store.get('fill') === 'on';
function applyModes() {
  fillOn = store.get('fill') === 'on';
  document.body.classList.toggle('fill', fillOn);
  document.body.classList.toggle('practice', store.get('practice') === 'on');
  S.current = -2;
}
document.querySelectorAll('#segFill button').forEach((b) => b.addEventListener('click', () => { store.set('fill', b.dataset.v); applyModes(); renderSettings(); }));
document.querySelectorAll('#segPractice button').forEach((b) => b.addEventListener('click', () => { store.set('practice', b.dataset.v); S.lines.forEach((l) => l.el && l.el.classList.remove('shown')); applyModes(); renderSettings(); }));
applyModes();

/* ---------- Device sync: favorites and My lines, matched through one private code ----------
   Every song or line carries the time of its last change; the newest change wins on every device.
   synccode = the code · syncmeta = { f: { id: {at, x?} }, l: { key: {at, x?} } } (x = removed) */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEV = { busy: false, again: false, timer: null, state: '', last: 0, sent: '', sentAt: 0 };
const lineKey = (d) => d.track + '|' + clean(d.en);
const keyOf = (kind, d) => (kind === 'f' ? d.id : lineKey(d));
const listOf = (kind) => (kind === 'f' ? getFavs() : getMyLines());
function getMeta() { try { const m = JSON.parse(store.get('syncmeta')); if (m && m.f && m.l) return m; } catch (e) {} return { f: {}, l: {} }; }
function setMeta(m) { store.set('syncmeta', JSON.stringify(m)); }
function newCode() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => CODE_CHARS[x % 32]).join(''); }
function showCode(c) { return c.replace(/(.{4})(?=.)/g, '$1-'); }

// Called on every save: remembers when each song or line was added or removed.
function noteChange(kind, before, after) {
  if (!store.get('synccode')) return;
  const m = getMeta(), was = new Set(before.map((d) => keyOf(kind, d))), is = new Set(after.map((d) => keyOf(kind, d)));
  const stamp = (k, gone) => { const at = Math.max(Date.now(), ((m[kind][k] || {}).at || 0) + 1); m[kind][k] = gone ? { at, x: 1 } : { at }; };
  is.forEach((k) => { if (!was.has(k)) stamp(k, false); });
  was.forEach((k) => { if (!is.has(k)) stamp(k, true); });
  setMeta(m);
  clearTimeout(DEV.timer); DEV.timer = setTimeout(syncNow, 1200);
}
function localDoc() {
  const m = getMeta(), doc = { v: 1, f: {}, l: {} };
  for (const kind of ['f', 'l']) {
    const list = listOf(kind);
    for (const k of Object.keys(m[kind])) if (m[kind][k].x) doc[kind][k] = { at: m[kind][k].at, x: 1 };
    // Songs saved before sync existed have no time yet: keep their order, older than any new change.
    list.forEach((d, i) => { const k = keyOf(kind, d), e = m[kind][k]; doc[kind][k] = { at: e && !e.x ? e.at : e ? e.at + 1 : list.length - i, d }; });
  }
  return doc;
}
// Never trust what arrives: fixed fields, limited sizes, and covers only from Spotify.
function tidy(raw) {
  const out = { v: 1, f: {}, l: {} }, limit = Date.now() + 864e5, str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const num = (v) => (Number.isFinite(v) ? v : 0);
  for (const kind of ['f', 'l']) {
    for (const e of Object.entries((raw && raw[kind]) || {}).slice(0, 5000)) {
      const k = e[0], v = e[1];
      if (!v || !Number.isFinite(v.at) || v.at > limit || k === '__proto__') continue;
      if (v.x) { if (Date.now() - v.at < 180 * 864e5) out[kind][k] = { at: v.at, x: 1 }; continue; }
      const d = v.d || {}, id = str(kind === 'f' ? d.id : d.track, 40);
      if (!/^[A-Za-z0-9]+$/.test(id)) continue;
      const img = /^https:\/\/[a-z0-9.-]+\.(scdn\.co|spotifycdn\.com)\//.test(d.img || '') ? str(d.img, 300) : '';
      const song = { name: str(d.name, 300), artist: str(d.artist, 300), img, dur: num(d.dur), album: str(d.album, 300), first: str(d.first, 300) };
      const item = kind === 'f' ? Object.assign({ id }, song)
        : Object.assign({ track: id, t: d.t == null ? null : num(d.t), en: str(d.en, 600), fa: str(d.fa, 600) }, song, { at: num(d.at) });
      out[kind][keyOf(kind, item)] = { at: v.at, d: item };
    }
  }
  return out;
}
function mergeDocs(a, b) {
  const out = { v: 1, f: {}, l: {} };
  for (const kind of ['f', 'l']) {
    for (const k of [...new Set([...Object.keys(a[kind]), ...Object.keys(b[kind])])].sort()) {
      const x = a[kind][k], y = b[kind][k];
      if (!x || !y) out[kind][k] = x || y;
      else if (x.at !== y.at) out[kind][k] = x.at > y.at ? x : y;
      else out[kind][k] = x.x ? x : y.x ? y : (JSON.stringify(x) >= JSON.stringify(y) ? x : y);
    }
  }
  return out;
}
function applyDoc(doc) {
  const m = { f: {}, l: {} }, lists = {};
  for (const kind of ['f', 'l']) {
    lists[kind] = Object.values(doc[kind]).filter((e) => !e.x).sort((p, q) => q.at - p.at).map((e) => e.d);
    // Anything sync can't carry (such as a local file with no Spotify ID) simply stays on this device.
    lists[kind].push(...listOf(kind).filter((d) => !/^[A-Za-z0-9]{1,40}$/.test(String((kind === 'f' ? d.id : d.track) || ''))));
    for (const k of Object.keys(doc[kind])) m[kind][k] = doc[kind][k].x ? { at: doc[kind][k].at, x: 1 } : { at: doc[kind][k].at };
  }
  const f = JSON.stringify(lists.f), l = JSON.stringify(lists.l);
  const changed = f !== JSON.stringify(getFavs()) || l !== JSON.stringify(getMyLines());
  if (changed) { store.set('favs', f); store.set('mylines', l); }
  setMeta(m);
  if (changed) { showFav(); if (curView === 'vFav') renderFavs(); }
}
async function syncCall(method, code, body, create) {
  const headers = { 'X-Lyrigo-Code': code };
  if (body) headers['Content-Type'] = 'application/json';
  if (create) headers.Authorization = 'Bearer ' + await accessToken();
  const r = await fetch('/api/sync' + (create ? '?create=1' : ''), { method, headers, body, cache: 'no-store' });
  let data = {}; try { data = await r.json(); } catch (e) {}
  return { status: r.status, data };
}
function forgetSync() { clearTimeout(DEV.timer); ['synccode', 'syncmeta', 'syncgone'].forEach((k) => store.del(k)); DEV.sent = ''; DEV.last = 0; DEV.state = ''; }
async function syncNow() {
  const code = store.get('synccode');
  if (!code) return;
  if (DEV.busy) { DEV.again = true; return; }
  DEV.busy = true;
  try {
    const got = await syncCall('GET', code);
    if (store.get('synccode') !== code) return; // turned off meanwhile
    if (got.status === 410) { forgetSync(); store.set('syncgone', '1'); return; }
    if (got.status !== 200 && got.status !== 404) throw new Error('busy');
    const remote = tidy(got.status === 200 ? got.data : null);
    const merged = mergeDocs(tidy(localDoc()), remote);
    applyDoc(merged);
    const text = JSON.stringify(merged);
    // The online copy can lag up to a minute behind our last upload, so don't send the same thing twice.
    const justSent = text === DEV.sent && Date.now() - DEV.sentAt < 90000;
    if (got.status === 404 || (text !== JSON.stringify(mergeDocs(remote, remote)) && !justSent)) {
      const put = await syncCall('PUT', code, text, got.status === 404);
      if (put.status === 413) { DEV.state = 'full'; return; }
      if (put.status !== 200) throw new Error('busy');
      DEV.sent = text; DEV.sentAt = Date.now();
    }
    DEV.last = Date.now(); DEV.state = 'ok';
    prepareFavs();
  } catch (e) { DEV.state = 'wait'; } finally {
    DEV.busy = false; renderSync();
    if (DEV.again) { DEV.again = false; clearTimeout(DEV.timer); DEV.timer = setTimeout(syncNow, 300); }
  }
}
// Songs that arrived from another device: save their lyrics and Persian here too, a few at a time.
let preparingFavs = false;
async function prepareFavs() {
  if (preparingFavs || !hasKey || store.get('prefetch') === 'off') return;
  preparingFavs = true;
  try {
    for (const f of getFavs().filter((x) => !store.get('tr_' + x.id) && !store.get('nolyrics_' + x.id)).slice(0, 5)) {
      const lines = linesOf(await getLyrics({ id: f.id, name: f.name, duration_ms: f.dur, artists: [{ name: f.first || f.artist }], album: { name: f.album } })).filter((l) => l.text);
      if (!lines.length) continue;
      await fetchTranslation(f.id, lines.map((l) => l.text), 'fa');
      if (curView === 'vFav') renderFavs();
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch (e) {}
  preparingFavs = false;
}
function startSync() {
  syncNow();
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  window.addEventListener('online', syncNow);
}
function syncText() {
  if (!store.get('synccode')) return store.get('syncgone') ? 'Off · the online data was deleted. Your lists are still here.' : 'Same favorites and lines on your phone and PC';
  if (DEV.state === 'full') return 'Your lists are too long to sync';
  if (DEV.state === 'wait') return 'Waiting for internet · will try again';
  if (!DEV.last) return 'Syncing…';
  const min = Math.floor((Date.now() - DEV.last) / 60000);
  return 'On · synced ' + (min < 1 ? 'just now' : min + ' min ago');
}
function renderSync() {
  $('devSyncInfo').textContent = syncText();
  $('devSyncBtn').textContent = store.get('synccode') ? 'Manage' : 'Set up';
}
function act(text, cls, fn) { const b = el('button', 'act' + (cls ? ' ' + cls : ''), text); b.addEventListener('click', () => fn(b)); return b; }
function syncSheet() {
  const c = openSheet(), code = store.get('synccode');
  if (!code) {
    c.append(el('div', 'title2', 'Sync your devices'), el('div', 'small', 'Create one private code here, then enter the same code once on your other device. Your lists are joined, so nothing is lost.'));
    c.append(el('div', 'small', 'Only your favorites and saved lines go online. No name, email or Spotify account.'));
    const err = el('div', 'err'); err.setAttribute('aria-live', 'polite');
    c.append(act('Create a code', 'primary2', async (b) => {
      if (DEV.busy) return;
      DEV.busy = true; b.disabled = true; b.textContent = 'Creating…'; err.textContent = '';
      try {
        const fresh = newCode();
        store.del('syncmeta');
        const doc = tidy(localDoc()), text = JSON.stringify(mergeDocs(doc, doc));
        const r = await syncCall('PUT', fresh, text, true);
        if (r.status !== 200) throw new Error(r.status === 401 ? 'login' : 'busy');
        store.set('synccode', fresh); store.del('syncgone');
        applyDoc(mergeDocs(tidy(localDoc()), doc));
        DEV.sent = text; DEV.sentAt = DEV.last = Date.now(); DEV.state = 'ok';
        renderSync(); syncSheet();
      } catch (e) { b.disabled = false; b.textContent = 'Create a code'; err.textContent = e.message === 'login' ? 'Spotify needs to be connected to create a code.' : 'That didn’t work. Check your internet and try again.'; }
      DEV.busy = false;
    }), act('I already have a code', '', enterCode), act('Cancel', 'cancel', closeSheet), err);
    return;
  }
  c.append(el('div', 'title2', 'Your private code'), el('div', 'code', showCode(code)));
  c.append(el('div', 'small', 'On your other device: Settings → Sync devices → I already have a code. Anyone with this code can see and change your lists, so keep it private.'));
  c.append(act('Copy code', 'primary2', async (b) => { try { await navigator.clipboard.writeText(showCode(code)); b.textContent = 'Copied ✓'; } catch (e) { b.textContent = 'Hold the code above to copy it'; } }),
    act('Sync now', '', async (b) => { b.textContent = 'Syncing…'; await syncNow(); b.textContent = DEV.state === 'ok' ? 'Synced ✓' : 'Couldn’t sync, try again'; }),
    act('Turn off on this device', '', () => { forgetSync(); renderSync(); closeSheet(); }),
    act('Delete online data', '', deleteSync), act('Close', 'cancel', closeSheet));
}
function enterCode() {
  const c = openSheet();
  c.append(el('div', 'title2', 'Enter your code'));
  const label = el('label', 'small', 'The 16 letters and numbers from your other device'); label.htmlFor = 'codeInput';
  const input = el('input'); input.id = 'codeInput'; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('autocapitalize', 'characters'); input.placeholder = 'XXXX-XXXX-XXXX-XXXX'; input.maxLength = 30;
  const err = el('div', 'err'); err.setAttribute('aria-live', 'polite');
  const go = act('Connect this device', 'primary2', async (b) => {
    const code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) { err.textContent = 'Check the code: it has 16 letters and numbers, and never uses 0, 1, O or I.'; return; }
    if (DEV.busy) return;
    DEV.busy = true; b.disabled = true; b.textContent = 'Connecting…'; err.textContent = '';
    let ok = false;
    try {
      const got = await syncCall('GET', code);
      if (got.status === 404) throw new Error('No list uses this code. If you just created it, wait a minute and try again.');
      if (got.status === 410) throw new Error('This code was deleted. Create a new one.');
      if (got.status !== 200) throw new Error('That didn’t work. Check your internet and try again.');
      const remote = tidy(got.data);
      store.del('syncmeta');
      const mine = tidy(localDoc());
      // Joining never removes anything that is on this device.
      for (const kind of ['f', 'l']) for (const k of Object.keys(mine[kind])) if (remote[kind][k] && remote[kind][k].x) mine[kind][k].at = remote[kind][k].at + 1;
      applyDoc(mergeDocs(mine, remote));
      store.set('synccode', code); store.del('syncgone');
      ok = true;
    } catch (e) { err.textContent = /fetch|network|load/i.test(e.message) ? 'You seem to be offline. Try again when you have internet.' : e.message; b.disabled = false; b.textContent = 'Connect this device'; }
    DEV.busy = false;
    if (ok) { await syncNow(); renderSync(); closeSheet(); }
  });
  input.addEventListener('input', () => { err.textContent = ''; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  c.append(label, input, err, go, act('Back', 'cancel', syncSheet));
  input.focus();
}
function deleteSync() {
  const c = openSheet(), err = el('div', 'err'); err.setAttribute('aria-live', 'polite');
  c.append(el('div', 'title2', 'Delete your online data?'), el('div', 'small', 'Sync stops on all your devices, and this code can’t be used again. The favorites and lines on each device stay there.'));
  c.append(act('Delete online data', 'primary2', async (b) => {
    b.disabled = true;
    try {
      const r = await syncCall('DELETE', store.get('synccode'));
      if (![200, 404, 410].includes(r.status)) throw new Error();
      forgetSync(); renderSync(); closeSheet();
    } catch (e) { b.disabled = false; err.textContent = 'Not deleted yet. Check your internet and try again.'; }
  }), act('Keep it', 'cancel', syncSheet), err);
}
$('devSyncBtn').addEventListener('click', syncSheet);

async function checkKey() {
  try { hasKey = (await (await fetch('/api/status')).json()).hasKey; } catch (e) { hasKey = true; }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

async function seek(ms) {
  S.moves++;
  S.progress = ms; S.at = performance.now();
  S.current = -2; S.scrolledTo = -1; S.holdUntil = 0;
  if (S.offline) return;
  try {
    const r = await spotify('PUT', '/me/player/seek?position_ms=' + Math.round(ms) + deviceParam('&'));
    if (r.status === 404) $('hint').textContent = 'Open Spotify on your phone first, then try again.';
    setTimeout(poll, 400);
  } catch (e) {}
}

function frame() {
  requestAnimationFrame(frame); // first, so one problem can never stop the clock
  if (S.shownPlay !== S.playing) {
    S.shownPlay = S.playing;
    $('playIcon').innerHTML = S.playing
      ? '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'
      : '<path d="M7 4l13 8-13 8z"/>';
  }
  if (S.trackId && S.loop && S.synced && S.lines[S.loopIdx] && S.playing) {
    const start = S.lines[S.loopIdx].t;
    const next = S.lines[S.loopIdx + 1];
    const end = next ? next.t : S.duration;
    const now = performance.now();
    if (lyricPos() >= end - 120 && now - S.lastLoop > 800) { S.lastLoop = now; seek(start - (S.offset || 0)); }
  }
  if (S.trackId) {
    const pos = Math.min(position(), S.duration);
    $('bar').style.width = (S.duration ? (pos / S.duration) * 100 : 0) + '%';
    $('pos').textContent = fmt(pos);
    if (S.synced && S.lines.length) {
      let idx = -1;
      const lp = pos + (S.offset || 0);
      for (let i = 0; i < S.lines.length; i++) { if (S.lines[i].t <= lp + 150) idx = i; else break; }
      if (idx !== S.current) {
        S.current = idx;
        S.lines.forEach((l, i) => { const shown = l.el.classList.contains('shown'); l.el.className = 'line' + (l.text ? '' : ' gap') + (i === idx ? ' now' : i < idx ? ' past' : '') + (shown ? ' shown' : ''); if (l.enEl) l.enEl.style.removeProperty('--p'); });
      }
      if (idx >= 0 && S.scrolledTo !== idx && !scrollHeld()) {
        S.scrolledTo = idx; S.manual = false; $('backNow').classList.remove('on');
        const box = $('lyrics'), el = S.lines[idx].el; box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2, behavior: 'smooth' });
      }
      if (idx >= 0 && fillOn && S.lines[idx].enEl) {
        const a = S.lines[idx].t, nx = S.lines[idx + 1], b = nx ? nx.t : S.duration;
        const pct = Math.max(0, Math.min(100, ((lp - a) / Math.max(300, b - a - 200)) * 100));
        S.lines[idx].enEl.style.setProperty('--p', pct.toFixed(1) + '%');
      }
    }
  }
}

/* ---------- Welcome tour (shown once after the first login) ---------- */
function runTour() {
  return new Promise((done) => {
    const slides = [...document.querySelectorAll('#tour .slide')].filter((sl) => (sl.dataset.only || (DEMO ? 'demo' : 'app')) === (DEMO ? 'demo' : 'app'));
    $('tourDots').replaceChildren(...slides.map(() => el('i')));
    const dots = [...$('tourDots').children];
    let k = 0;
    const go = (n) => {
      k = Math.max(0, Math.min(slides.length - 1, n));
      slides.forEach((sl, i) => { sl.classList.toggle('on', i === k); sl.classList.toggle('left', i < k); });
      dots.forEach((d, i) => d.classList.toggle('on', i === k));
      $('tourPrev').disabled = k === 0;
      $('tourNav').classList.toggle('last', k === slides.length - 1);
      $('tourSkip').style.visibility = k === slides.length - 1 ? 'hidden' : 'visible';
    };
    const finish = () => { store.set('tour', 'done'); $('tourPrev').onclick = $('tourNext').onclick = $('tourGo').onclick = $('tourSkip').onclick = null; done(); };
    $('tourPrev').onclick = () => go(k - 1);
    $('tourNext').onclick = () => go(k + 1);
    $('tourGo').onclick = finish;
    $('tourSkip').onclick = finish;
    go(0); show('tour');
  });
}
$('tourAgain').addEventListener('click', async () => { await runTour(); show('player'); showView('vLyrics'); });

/* ---------- Screens ---------- */
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
}
function showHome() {
  const hasId = !!store.get('client_id');
  $('setupBox').style.display = hasId ? 'none' : 'flex';
  $('connect').style.display = hasId ? 'block' : 'none';
  show('home');
}

$('saveId').addEventListener('click', () => {
  const v = $('clientId').value.trim();
  if (!/^[A-Za-z0-9]{20,64}$/.test(v)) { $('homeNote').textContent = 'That doesn’t look like a Client ID. Copy it again from the Spotify dashboard.'; return; }
  store.set('client_id', v);
  $('homeNote').textContent = 'Saved. Now connect Spotify.';
  showHome();
});
$('connect').addEventListener('click', login);

/* ---------- Demo: the same app with invented songs and its own clock ---------- */
function playDemo(id, positionMs) {
  const item = DEMO_ITEMS.find((t) => t.id === id) || DEMO_ITEMS[0];
  showView('vLyrics');
  loadTrack(item);
  S.progress = Math.max(0, positionMs || 0); S.at = performance.now(); S.playing = true; S.duration = item.duration_ms;
  $('hint').textContent = defaultHint();
}
function demoStep(n) {
  const at = DEMO_ITEMS.findIndex((t) => t.id === S.trackId);
  playDemo(DEMO_ITEMS[(at + n + DEMO_ITEMS.length) % DEMO_ITEMS.length].id);
}
// The video editor opens with a sample picture, so a visitor sees a result at once. The clock waits meanwhile.
async function demoVideo(opts) {
  const was = S.playing;
  S.progress = position(); S.at = performance.now(); S.playing = false;
  opts.onClose = () => { S.at = performance.now(); S.playing = was; };
  opts.hint = 'Sample picture. Use your own in “Video”.';
  try { const r = await fetch('/demo-photo.jpg'); if (r.ok) opts.media = await r.blob(); } catch (e) {} // without it, the visitor chooses a picture
  LyrigoClip.open(opts);
}
function demoMake() {
  if (!S.lines.length) return;
  const c = openSheet(), i = Math.max(0, S.current);
  c.append(el('div', 'title2', 'Make a video or photo'), el('div', 'small', 'From the lines you see now. Everything is made on your device.'));
  c.append(act('🎬  Video, in time with the song', 'primary2', () => { closeSheet(); const at = Math.min(i, Math.max(0, S.lines.length - 3)); shareVideo(lineData(at), at, at + 2); }),
    act('🖼️  Photo card', '', () => shareLine(lineData(i))), act('Cancel', 'cancel', closeSheet));
}
async function startDemo() {
  S.offline = true; hasKey = true;
  for (const s of DEMO_SONGS) {
    const d = demoData(s);
    store.set('ly_' + s.id, JSON.stringify(d.ly)); store.set('tr_' + s.id, JSON.stringify(d.tr)); store.set('gl_' + s.id, d.gl);
  }
  $('devSyncBox').style.display = 'none';
  $('accountInfo').textContent = 'Not connected: this is the demo'; $('logout').textContent = 'Leave the demo';
  document.body.classList.add('demo');
  $('demoMake').textContent = '🎬  Make a video or photo';
  $('demoMake').addEventListener('click', demoMake);
  $('tourFirst').querySelector('p').textContent = 'This demo plays two invented songs, without sound. Each line appears in sync, with Persian under it. Tap a line to jump there.';
  if (store.get('tour') !== 'done') await runTour();
  show('player');
  playDemo(DEMO_ITEMS[0].id);
  setInterval(() => { if (S.playing && !S.loop && position() >= S.duration) demoStep(1); }, 500);
  frame();
}

(async function start() {
  if (DEMO) return startDemo();
  try {
    await finishLogin();
  } catch (e) {
    $('homeNote').textContent = e.message + '. Try Connect Spotify again.';
    return showHome();
  }
  ['ly_null', 'tr_null', 'off_null', 'gl_null'].forEach((k) => store.del(k)); // older versions mixed up songs from your own files
  if (!store.get('client_id') || !store.get('refresh')) return showHome();
  show('splash');
  const keyCheck = checkKey();
  await new Promise((r) => { const t = setTimeout(r, 3000); $('splash').addEventListener('click', () => { clearTimeout(t); r(); }, { once: true }); });
  await keyCheck;
  $('splash').classList.add('leaving');
  await new Promise((r) => setTimeout(r, 450));
  if (store.get('tour') !== 'done') await runTour();
  show('player');
  poll();
  setInterval(poll, 1000);
  startSync();
  requestAnimationFrame(frame);
})();
