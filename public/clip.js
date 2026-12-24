// Lyrigo — share 1–3 lyric lines as a silent video on the user's own clip or photo.
// Everything happens on the device; the clip or photo is never uploaded.
(function () {
'use strict';
const CLIP = { W: 720, H: 1280, FPS: 30, DARK: 0.66, SIMPLE: 10, MIN: 5, MAX: 30, HOLD: 6, TRIM_MIN: 3, TRIM_MAX: 30 };
const CLIP_TYPES = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];

function clipType() {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
  return CLIP_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || null;
}
function waitFor(target, good, ms, message) {
  return new Promise((ok, no) => {
    const end = (fn, v) => { clearTimeout(t); target.removeEventListener(good, yes); target.removeEventListener('error', bad); fn(v); };
    const yes = () => end(ok), bad = () => end(no, new Error(message));
    const t = setTimeout(bad, ms);
    target.addEventListener(good, yes); target.addEventListener('error', bad);
  });
}
async function openClip(video, file) {
  if (video.src) URL.revokeObjectURL(video.src);
  video.muted = true; video.playsInline = true; video.loop = true; video.preload = 'auto';
  const ready = waitFor(video, 'loadeddata', 20000, 'This clip can’t be opened here. Try another one.');
  video.src = URL.createObjectURL(file); video.load();
  await ready;
  if (!video.videoWidth) throw new Error('This file has no picture. Choose a video.');
}
// A photo is softened once for each position, and then zooms in slowly while the video is made.
// Small pictures of the clip for the trim bar. If the phone can't make them, the bar is simply plain.
async function clipThumbs(url, seconds, count, each, alive) {
  const t = document.createElement('video'); t.muted = true; t.playsInline = true; t.preload = 'auto';
  try {
    const ready = waitFor(t, 'loadeddata', 8000, ''); t.src = url; t.load(); await ready;
    for (let i = 0; i < count && alive(); i++) {
      await seekClip(t, Math.min(seconds - 0.05, (i + 0.5) * seconds / count));
      const c = document.createElement('canvas'); c.width = 72; c.height = 88;
      const k = Math.max(72 / t.videoWidth, 88 / t.videoHeight), w = 72 / k, h = 88 / k;
      c.getContext('2d').drawImage(t, (t.videoWidth - w) / 2, (t.videoHeight - h) / 2, w, h, 0, 0, 72, 88);
      each(i, c);
    }
  } catch (e) {} finally { t.removeAttribute('src'); t.load(); }
}
async function openPhoto(file) {
  const im = new Image(), url = URL.createObjectURL(file);
  try {
    const ready = waitFor(im, 'load', 20000, 'This photo can’t be opened here. Try another one.');
    im.src = url; await ready;
    const w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, 2000 / Math.max(w, h));
    const pic = document.createElement('canvas'); pic.width = Math.max(1, Math.round(w * k)); pic.height = Math.max(1, Math.round(h * k));
    const m = pic.getContext('2d'); m.imageSmoothingQuality = 'high'; m.fillStyle = '#fff'; m.fillRect(0, 0, pic.width, pic.height); m.drawImage(im, 0, 0, pic.width, pic.height);
    const photo = document.createElement('canvas'); photo.width = CLIP.W; photo.height = CLIP.H;
    return { photo, pic, w, h, view: null };
  } finally { URL.revokeObjectURL(url); }
}
async function seekClip(video, t) {
  if (Math.abs(video.currentTime - t) < 0.03) return;
  const done = waitFor(video, 'seeked', 8000, 'This clip didn’t respond. Try another one.');
  video.currentTime = t; await done;
}

/* Text is drawn once, then only placed on every frame. */
function clipWrap(ctx, text, max) {
  const out = []; let cur = '';
  for (const w of text.trim().split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (cur && ctx.measureText(t).width > max) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur);
  return out;
}
// Same number of rows, but of similar length, so no word is left alone.
function clipBalance(ctx, text, max) {
  const first = clipWrap(ctx, text, max); if (first.length < 2) return first;
  let lo = max / 2, hi = max;
  while (hi - lo > 4) { const mid = (lo + hi) / 2, r = clipWrap(ctx, text, mid); if (r.length > first.length || r.some((t) => ctx.measureText(t).width > mid)) lo = mid; else hi = mid; }
  return clipWrap(ctx, text, hi);
}
function clipCut(ctx, text, max) { if (ctx.measureText(text).width <= max) return text; let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1); return t + '…'; }
const BLACK = '#0B0B0D', OUTLINE = { '#ff3b3b': '#000', '#ff8a00': '#000', '#2f9bff': '#000', '#ff4fb8': '#000' };
const FA_FONT = { css: 'LyVazir', scale: 0.8 };
const SIDE = 48, TOP_EDGE = 40, LOW_EDGE = 1112; // the song name and logo live under LOW_EDGE
/* o = { lines: [{ en, fa }], layout: 'pairs' | 'groups' | 'en' | 'fa', alignEn, alignFa, enColor, faColor, sizeEn, sizeFa, title, artist, times }
   times = seconds at which each line is sung, or null.
   Returns movable texts (items) and the fixed footer. */
// "Song [From Film: Original Score]" → "Song": the extra parts are for catalogues, not for a story.
function shortTitle(t) {
  const extra = /\b(from|feat|ft|featuring|with|remaster(ed)?|version|edit|live|score|soundtrack|ost|deluxe|bonus|mono|stereo|mix|explicit|anniversary|acoustic)\b/i;
  const c = String(t || '').replace(/\s*\[[^\]]*\]/g, '').replace(/\s*\(([^)]*)\)/g, (m, x) => (extra.test(x) ? '' : m)).replace(/\s+[-–]\s+(.*)$/, (m, x) => (extra.test(x) ? '' : m)).trim();
  return c || String(t || '').trim();
}
async function clipText(o) {
  try { await Promise.all([document.fonts.load('700 60px LyInter', 'Aé'), document.fonts.load('500 30px LyInter', 'Aé'), document.fonts.load(`500 50px ${FA_FONT.css}`, 'سلام')]); } catch (e) {}
  const { W, H } = CLIP, max = W - SIDE * 2, probe = document.createElement('canvas').getContext('2d');
  const useEn = o.layout !== 'fa', useFa = o.layout !== 'en';
  const part = (l, fa) => ({ fa, i: o.lines.indexOf(l), text: (fa ? l.fa : l.en).trim() });
  let groups;
  if (o.layout === 'pairs') groups = o.lines.map((l, i) => ({ id: 'p' + i, parts: [part(l, false), part(l, true)] }));
  else groups = [useEn && { id: 'en', parts: o.lines.map((l) => part(l, false)) }, useFa && { id: 'fa', parts: o.lines.map((l) => part(l, true)) }].filter(Boolean);
  groups.forEach((g) => { g.parts = g.parts.filter((p) => p.text); });
  groups = groups.filter((g) => g.parts.length);
  /* Spacing, in parts of the letter size: rows of one sentence stay close, a new sentence gets clear space,
     and a translation stays nearer to its own line than to the next one. */
  const base = (fa, k) => 66 * (fa ? FA_FONT.scale * k.fa : k.en);
  const fontOf = (fa, k) => (fa ? `500 ${base(fa, k).toFixed(1)}px ${FA_FONT.css}, sans-serif` : `700 ${base(fa, k).toFixed(1)}px LyInter, sans-serif`);
  const ROW = { en: { up: 0.94, down: 0.24 }, fa: { up: 1.0, down: 0.4 } };
  const layout = (g, k) => {
    let h = 0, w = 0; const rows = [];
    g.parts.forEach((p, i) => {
      const em = base(p.fa, k), r = p.fa ? ROW.fa : ROW.en, prev = i ? g.parts[i - 1] : null;
      if (prev) h += prev.fa !== p.fa ? 0.22 * Math.max(em, base(prev.fa, k)) : (p.fa ? 0.62 : 0.66) * em;
      probe.font = fontOf(p.fa, k); probe.direction = p.fa ? 'rtl' : 'ltr';
      for (const t of clipBalance(probe, p.text, max)) { rows.push({ t, fa: p.fa, i: p.i, base: h + r.up * em }); h += (r.up + r.down) * em; w = Math.max(w, probe.measureText(t).width); }
    });
    return { id: g.id, rows, w, h };
  };
  const measure = (k) => {
    const list = groups.map((g) => layout(g, k)), space = 0.95 * Math.max(useEn ? base(false, k) : 0, useFa ? base(true, k) : 0);
    return { list, space, total: list.reduce((n, b) => n + b.h, space * (list.length - 1)), wide: list.some((b) => b.w > max) };
  };
  // 1. A comfortable starting size for these lines. 2. Each language's own size on top of it, without touching the other one.
  let fit = 1; while (fit > 0.35) { const m = measure({ en: fit, fa: fit }); if (!m.wide && m.total <= 860) break; fit -= 0.02; }
  const size = { en: fit * (o.sizeEn || 1), fa: fit * (o.sizeFa || 1) };
  let m = measure(size);
  // Only if the picture is full: the language that was enlarged most gives way first.
  for (let n = 0; n < 120 && (m.wide || m.total > 1056); n++) { const k = !useFa || (useEn && size.en / fit >= size.fa / fit) ? 'en' : 'fa'; size[k] -= 0.02; m = measure(size); }
  const blocks = m.list, gap = m.space;
  const total = blocks.reduce((n, b) => n + b.h, gap * (blocks.length - 1)), PAD = 26;
  let y = Math.max(TOP_EDGE + 40, 600 - total / 2);
  const items = blocks.map((b, n) => {
    const kinds = [...new Set(b.rows.map((r) => (r.fa ? o.alignFa : o.alignEn)))];
    const width = kinds.length > 1 ? max : b.w, layers = new Map();
    for (const r of b.rows) {
      const key = o.times ? r.i : 0; // with song timing, every line can appear by itself
      if (!layers.has(key)) {
        const c = document.createElement('canvas'); c.width = Math.ceil(width) + PAD * 2; c.height = Math.ceil(b.h) + PAD * 2;
        c.getContext('2d').textBaseline = 'alphabetic';
        layers.set(key, { img: c, from: o.times ? Math.max(0, o.times[r.i] - 0.2) : 0.3 });
      }
      const x = layers.get(key).img.getContext('2d');
      const al = r.fa ? o.alignFa : o.alignEn;
      x.font = fontOf(r.fa, size); x.direction = r.fa ? 'rtl' : 'ltr'; x.fillStyle = r.fa ? o.faColor : o.enColor; x.textAlign = al;
      const at = al === 'left' ? PAD : al === 'right' ? PAD + width : PAD + width / 2, edge = OUTLINE[x.fillStyle];
      if (x.fillStyle === BLACK.toLowerCase()) { // black sits on a white label, or it would disappear
        const em = base(r.fa, size), side = Math.min(22, em * 0.3), wide = x.measureText(r.t).width, left = al === 'left' ? at : al === 'right' ? at - wide : at - wide / 2, top = PAD + r.base - em * (r.fa ? 1.0 : 0.93), high = em * (r.fa ? 1.42 : 1.19), rad = em * 0.18;
        x.fillStyle = '#FFFFFF'; x.beginPath(); x.moveTo(left - side + rad, top);
        const L = left - side, R = left + wide + side, B = top + high;
        x.arcTo(R, top, R, B, rad); x.arcTo(R, B, L, B, rad); x.arcTo(L, B, L, top, rad); x.arcTo(L, top, R, top, rad); x.fill(); x.fillStyle = BLACK;
      }
      // Strong colors get a thin edge, so they stay readable on any picture.
      if (edge) { x.lineJoin = 'round'; x.strokeStyle = edge; x.lineWidth = base(r.fa, size) * 0.13; x.strokeText(r.t, at, PAD + r.base); }
      x.fillText(r.t, at, PAD + r.base);
    }
    const al = kinds.length > 1 ? 'center' : kinds[0];
    const home = { x: al === 'left' ? SIDE + width / 2 : al === 'right' ? W - SIDE - width / 2 : W / 2, y: y + b.h / 2 };
    y += b.h + gap;
    const f1 = b.rows.find((r) => r.fa); return { id: b.id, faFrom: !f1 ? 1e9 : b.rows[0].fa ? -1e9 : f1.base - base(true, size), layers: [...layers.values()], pad: PAD, w: width, h: b.h, home, at: { ...home } };
  });
  const foot = document.createElement('canvas'); foot.width = W; foot.height = H;
  const f = foot.getContext('2d'); f.fillStyle = '#fff'; f.textBaseline = 'middle'; f.textAlign = 'center';
  // A long name gets smaller first, and is only cut if it still doesn't fit.
  const footRow = (t, weight, big, least, y, color) => { if (!t) return; let n = big; do { f.font = `${weight} ${n}px LyInter, sans-serif`; } while (f.measureText(t).width > max && --n >= least); f.fillStyle = color; f.fillText(clipCut(f, t, max), W / 2, y); };
  const two = o.title && o.artist;
  footRow(o.title, 700, 29, 21, two ? 1144 : 1168, '#fff'); footRow(o.artist, 500, 24, 19, two ? 1181 : 1168, 'rgba(255,255,255,.82)');
  f.font = '700 34px LyInter, sans-serif'; f.textAlign = 'left';
  const icon = 52, space = 13, w1 = f.measureText('Lyri').width, lx = (W - icon - space - f.measureText('Lyrigo').width) / 2 + 1.5, ly = 1230;
  clipIcon(f, lx, ly - icon / 2, icon);
  f.fillStyle = '#fff'; f.fillText('Lyri', lx + icon + space, ly + 2.5); f.fillStyle = '#F2B33D'; f.fillText('go', lx + icon + space + w1, ly + 2.5); // capital letters level with the icon
  return { items, foot };
}
// The app's icon, drawn from the same shapes as icons/mark.svg.
function clipIcon(x, left, top, size) {
  const k = size / 180, bar = (a, b, w, h, r, color) => { x.fillStyle = color; x.beginPath(); const X = left + a * k, Y = top + b * k, R = r * k, Wd = w * k, Ht = h * k; x.moveTo(X + R, Y); x.arcTo(X + Wd, Y, X + Wd, Y + Ht, R); x.arcTo(X + Wd, Y + Ht, X, Y + Ht, R); x.arcTo(X, Y + Ht, X, Y, R); x.arcTo(X, Y, X + Wd, Y, R); x.fill(); };
  bar(-7, -7, 194, 194, 46, 'rgba(255,255,255,.55)'); // a light edge, so the icon also shows on dark pictures
  bar(0, 0, 180, 180, 40, '#0B0B0D');
  bar(36, 74, 10, 32, 5, '#F2B33D'); bar(52, 58, 10, 64, 5, '#F2B33D'); bar(68, 68, 10, 44, 5, '#F2B33D');
  bar(92, 66, 52, 10, 5, '#fff'); bar(92, 85, 38, 10, 5, '#fff'); bar(92, 104, 46, 10, 5, '#fff');
}
// Keeps a text inside the picture and above the fixed name and logo. A missing x or y means "where it was".
function placeText(text, id, x, y) {
  const it = text.items.find((i) => i.id === id); if (!it) return;
  const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  if (x == null) x = it.home.x; if (y == null) y = it.home.y;
  if (Math.abs(x - CLIP.W / 2) < 14) x = CLIP.W / 2; // snaps to the middle
  it.at = { x: clamp(x, it.w / 2 + 20, CLIP.W - it.w / 2 - 20), y: clamp(y, it.h / 2 + TOP_EDGE, LOW_EDGE - it.h / 2) };
}

const clipSoft = document.createElement('canvas'); clipSoft.width = 216; clipSoft.height = 384;
// view = { z: zoom, x, y: which point of the picture is in the middle (0–1) }
function cropOf(w, h, view) {
  const { W, H } = CLIP, k = Math.max(W / w, H / h) * view.z, sw = W / k, sh = H / k;
  view.x = Math.max(sw / 2 / w, Math.min(1 - sw / 2 / w, view.x)); view.y = Math.max(sh / 2 / h, Math.min(1 - sh / 2 / h, view.y));
  return [view.x * w - sw / 2, view.y * h - sh / 2, sw, sh];
}
// Drawn small, then enlarged: a gentle blur that also works in Safari.
function softly(ctx, source, w, h, view) {
  const s = clipSoft.getContext('2d');
  s.imageSmoothingEnabled = ctx.imageSmoothingEnabled = true; s.imageSmoothingQuality = ctx.imageSmoothingQuality = 'high';
  s.drawImage(source, ...cropOf(w, h, view), 0, 0, clipSoft.width, clipSoft.height);
  ctx.globalAlpha = 1; ctx.drawImage(clipSoft, 0, 0, CLIP.W, CLIP.H);
}
function drawClip(ctx, media, text, t, seconds, view) {
  const { W, H, DARK } = CLIP;
  if (media.photo) {
    const key = [view.z, view.x, view.y].join();
    if (media.view !== key) { softly(media.photo.getContext('2d'), media.pic, media.pic.width, media.pic.height, view); media.view = [view.z, view.x, view.y].join(); }
    const z = 1 + 0.08 * Math.max(0, Math.min(1, t / seconds));
    ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(media.photo, (W - W * z) / 2, (H - H * z) / 2, W * z, H * z);
  } else softly(ctx, media, media.videoWidth, media.videoHeight, view);
  ctx.fillStyle = `rgba(0,0,0,${DARK})`; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(text.foot, 0, 0);
  for (const it of text.items) for (const l of it.layers) {
    const p = Math.max(0, Math.min(1, (t - l.from) / 0.45)); if (!p) continue;
    ctx.globalAlpha = p; ctx.drawImage(l.img, Math.round(it.at.x - l.img.width / 2), Math.round(it.at.y - l.img.height / 2 + (1 - p) * 20));
  }
  ctx.globalAlpha = 1;
}

// Records the canvas in real time. Call it from a tap, so the iPhone allows the clip to play.
async function recordClip(canvas, video, text, start, total, view, onProgress) {
  const type = clipType();
  if (!type) throw new Error('This browser can’t make videos. On iPhone, update iOS and use Safari.');
  const ctx = canvas.getContext('2d');
  if (!video.photo) {
    try { await video.play(); } catch (e) { throw new Error('The phone didn’t let the clip play. Turn off Low Power Mode and try again.'); }
    await seekClip(video, start);
  }
  drawClip(ctx, video, text, 0, total, view);
  const stream = canvas.captureStream(CLIP.FPS), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6000000 }), parts = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
  const stopped = new Promise((ok, no) => { rec.onstop = ok; rec.onerror = () => no(new Error('Recording stopped. Try again.')); });
  let frames = 0, slowest = 0, hidden = false;
  rec.start();
  await new Promise((ok) => {
    const t0 = performance.now(); let last = t0;
    const tick = () => {
      const now = performance.now(), t = (now - t0) / 1000;
      if (document.hidden) { hidden = true; return ok(); }
      if (t >= total) return ok();
      if (now - last >= 1000 / CLIP.FPS - 5 || !frames) { slowest = Math.max(slowest, now - last); last = now; frames++; drawClip(ctx, video, text, t, total, view); onProgress(t / total); }
      requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden) { hidden = true; ok(); } }, { once: true });
    tick();
  });
  if (rec.state !== 'inactive') rec.stop();
  await stopped; stream.getTracks().forEach((x) => x.stop());
  if (hidden) throw new Error('Recording stopped because you left the page. Keep it open and try again.');
  const mime = (rec.mimeType || type).split(';')[0], blob = new Blob(parts, { type: mime });
  if (blob.size < 5000) throw new Error('The video came out empty. Try again.');
  return { blob, ext: mime.includes('mp4') ? 'mp4' : 'webm', type, fps: Math.round(frames / total), slowest: Math.round(slowest) };
}
const FONTS = `
@font-face{font-family:LyInter;font-weight:500;src:url(/fonts/inter-latin-ext-500.woff2);unicode-range:U+0100-02FF,U+1E00-1EFF}
@font-face{font-family:LyInter;font-weight:700;src:url(/fonts/inter-latin-ext-700.woff2);unicode-range:U+0100-02FF,U+1E00-1EFF}
@font-face{font-family:LyInter;font-weight:500;src:url(/fonts/inter-latin-500.woff2);unicode-range:U+0-FF,U+2000-206F,U+20AC}
@font-face{font-family:LyInter;font-weight:700;src:url(/fonts/inter-latin-700.woff2);unicode-range:U+0-FF,U+2000-206F,U+20AC}
@font-face{font-family:LyVazir;src:url(/fonts/vazirmatn.woff2)}`;
const PALETTES = {
  Light: [['#FFFFFF', 'White'], ['#FFD166', 'Yellow'], ['#FFC49B', 'Orange'], ['#FFADAD', 'Red'], ['#FFC2D1', 'Pink'], ['#A5D8FF', 'Blue'], ['#B2F2BB', 'Green']],
  Sharp: [['#FF3B3B', 'Red'], ['#FF8A00', 'Orange'], ['#FFE600', 'Yellow'], ['#1FE06A', 'Green'], ['#2F9BFF', 'Blue'], ['#FF4FB8', 'Pink'], ['#0B0B0D', 'Black']]
};
const COLORS = [...PALETTES.Light, ...PALETTES.Sharp];
const CSS = `
:host{all:initial}
.lc{--bg:#101218;--c2:#1C202B;--c3:#2A2F3D;--text:#EDEDF2;--muted:#A3A7B5;--amber:#F2B33D;position:fixed;top:0;right:0;bottom:0;left:0;max-height:100dvh;margin:0;z-index:80;background:var(--bg);color:var(--text);font:500 14px/1.4 LyInter,system-ui,sans-serif;text-align:left;overflow:hidden;overscroll-behavior:none;display:flex;flex-direction:column;padding:calc(12px + env(safe-area-inset-top)) 0 env(safe-area-inset-bottom)}
.lc>.top,.lc>.dock,.lc>.nav{align-self:center;width:100%;max-width:480px}.lc>.nav{width:calc(100% - 24px)}
.lc>.cap{position:fixed;top:0;left:0;right:0;height:calc(12px + env(safe-area-inset-top));background-color:#101218;z-index:5;pointer-events:none}
.lc *{box-sizing:border-box;min-width:0}.lc [hidden]{display:none!important}.lc p,.lc h2{margin:0}.lc h2{font-size:20px;font-weight:700}
.lc button,.lc textarea,.lc input{font:inherit;color:inherit;margin:0;min-height:0;border:0;background:none;padding:0;-webkit-appearance:none;appearance:none;touch-action:manipulation;cursor:pointer}.lc textarea{cursor:text}
.lc button:focus-visible,.lc [role=slider]:focus-visible,.lc input:focus-visible,.lc textarea:focus-visible{outline:3px solid #fff;outline-offset:2px}.lc button:disabled{opacity:.45}
.lc input[type=range]{-webkit-appearance:auto;appearance:auto;width:100%;height:40px;accent-color:var(--amber)}.lc .fa{font-family:LyVazir,sans-serif;direction:rtl;text-align:right}
.lc .top{display:flex;gap:8px;align-items:center;padding:0 12px 8px;flex:none}.lc .top button{height:42px;border-radius:21px;background:var(--c2);font-weight:700;padding:0 16px;display:flex;align-items:center;gap:7px}.lc .top .sp{flex:1}.lc .top .go{background:var(--amber);color:#101218;font-size:16px;padding:0 20px;min-width:92px;justify-content:center}.lc .top .ic1{width:42px;padding:0;justify-content:center}
.lc .stage{flex:1;min-height:0;position:relative;display:flex;justify-content:center}.lc .stage>canvas{height:100%;max-width:100%;aspect-ratio:9/16;border-radius:18px;background:#000;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.lc .tag{position:absolute;bottom:12px;left:0;right:0;text-align:center;font-weight:700;pointer-events:none}.lc .tag span{display:inline-block;background:rgba(0,0,0,.82);padding:8px 16px;border-radius:18px;margin:0 12px}
.lc .dock{flex:none;height:164px;padding:10px 12px 6px;display:flex;flex-direction:column;justify-content:center;gap:9px}
.lc .nav{flex:none;display:flex;margin:0 12px 10px;background:var(--c2);border-radius:26px;padding:4px}.lc .nav button{flex:1;height:46px;border-radius:22px;color:var(--muted);font-weight:700;display:flex;align-items:center;justify-content:center;gap:7px}.lc .nav [aria-pressed=true]{background:var(--c3);color:var(--amber)}
.lc .looks{display:flex;gap:11px;align-items:flex-end;overflow-x:auto;margin:0 -12px;padding:4px 14px 2px;scrollbar-width:none}.lc .looks button{flex:none;text-align:center;font-size:13px;color:var(--muted)}.lc .looks canvas,.lc .looks .plus{display:block;width:66px;height:117px;border-radius:12px;margin:0 auto 5px;background:var(--c2)}.lc .looks .plus{display:grid;place-items:center;border:1.5px dashed #5b6275;color:var(--text);font-size:26px}.lc .looks [aria-pressed=true]{color:#fff;font-weight:700}.lc .looks [aria-pressed=true] canvas{outline:3px solid var(--amber);outline-offset:1px}
.lc .rw{display:flex;gap:10px;align-items:center}.lc .rw>span.nt{flex:none}.lc .seg{display:flex;background:var(--c2);border-radius:14px;padding:3px;flex:1}.lc .seg button{flex:1;height:38px;border-radius:11px;color:var(--muted);font-weight:700;display:grid;place-items:center;padding:0 6px;font-size:13px}.lc .seg [aria-pressed=true]{background:var(--c3);color:#fff}.lc .seg.hot [aria-pressed=true]{background:var(--amber);color:#101218}.lc .seg button.fa{text-align:center;font-size:15px}
.lc .tiles{display:flex;gap:8px}.lc .tiles button{flex:1;height:84px;border-radius:14px;background:var(--c2);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;font-size:13px;line-height:1.2}.lc .tiles [aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--amber);color:var(--amber)}.lc .pic{display:flex;flex-direction:column;gap:4px;width:36px}.lc .pic i{height:4px;border-radius:2px;background:#fff}.lc .pic i.f{background:#FFD166;width:70%;margin-left:auto}
.lc .sw{display:flex;justify-content:space-between;padding:3px 4px}.lc .sw button{flex:none;width:36px;height:36px;border-radius:50%}.lc .sw .dark{box-shadow:inset 0 0 0 1.5px #8A8F9E}.lc .sw [aria-pressed=true]{outline:3px solid #fff;outline-offset:2px}
.lc .pillb{height:42px;border-radius:21px;background:var(--c2);font-weight:700;padding:0 15px;flex:none}.lc .nt{font-size:13px;color:var(--muted)}.lc .nt.warn{color:#FFB4A8}.lc .nt.long{color:#FFD166}.lc .nt.good{color:#A9DB7A}.lc .len{font-weight:700;text-align:center;line-height:1.3}.lc .c{text-align:center}
.lc .song{position:relative}.lc .chips{position:relative;height:36px}.lc .chips button{position:absolute;top:0;height:33px;border-radius:9px;background:var(--c2);color:var(--text);font-size:12.5px;padding:0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}.lc .chips [aria-pressed=true]{background:var(--amber);color:#101218;font-weight:700}.lc .chips .out{opacity:.45;text-decoration:line-through}.lc .wave{display:block;width:100%;height:38px}.lc .head{position:absolute;top:32px;bottom:0;width:2px;background:#fff;pointer-events:none}.lc .head::before{content:'';position:absolute;left:-4px;top:-3px;width:10px;height:10px;border-radius:50%;background:#fff}
.lc .trim{position:relative;height:50px;margin:0 14px;touch-action:none;-webkit-user-select:none;user-select:none}.lc .film{position:absolute;inset:3px 0;display:flex;overflow:hidden;border-radius:8px;background:var(--c3)}.lc .film canvas{flex:1;width:12.5%;height:44px;object-fit:cover;opacity:.8;pointer-events:none}.lc .win{position:absolute;top:0;bottom:0;border:3px solid var(--amber);border-radius:10px}.lc .grip{position:absolute;top:-3px;bottom:-3px;left:-14px;width:16px;background:var(--amber);border-radius:8px 0 0 8px}.lc .grip::after{content:'';position:absolute;left:7px;top:16px;bottom:16px;width:2px;background:#101218}.lc .grip.end{left:auto;right:-14px;border-radius:0 8px 8px 0}
.lc .page{position:absolute;inset:0;background:var(--bg);z-index:3;overflow:auto;padding:calc(18px + env(safe-area-inset-top)) max(16px, calc(50% - 230px)) calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:11px}.lc .ph{display:flex;justify-content:space-between;align-items:center;gap:10px}.lc .done{height:42px;padding:0 20px;border-radius:21px;background:var(--amber);color:#101218;font-weight:700;flex:none}
.lc .list{flex:1;min-height:120px;overflow:auto;display:flex;flex-direction:column;gap:9px;padding:2px}
.lc .row{width:100%;flex:none;text-align:left;border-radius:14px;background:var(--c2);padding:11px 14px;font-size:15px}.lc .row .fa{display:block;color:var(--muted);font-size:14px}.lc .row[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--amber);background:#2a2519}
.lc textarea{width:100%;flex:none;border-radius:14px;background:var(--c2);padding:10px 14px;font-size:16px;resize:none;display:block}.lc .fld{display:grid;gap:4px;font-size:13px;color:var(--muted)}.lc .fld textarea{color:var(--text)}
.lc .fixed{margin:0 2px}.lc .fixed .win{cursor:grab}.lc .marks i{position:absolute;top:0;bottom:0;border-left:2px solid var(--amber);padding-left:4px;font-style:normal;font-weight:700;font-size:13px;line-height:44px;color:#fff;text-shadow:0 0 4px #000,0 0 4px #000}.lc .marks i:first-child{border-left:0}
.lc .out1{display:block;height:min(54vh,520px);max-width:100%;aspect-ratio:9/16;border-radius:18px;margin:auto;background:#000}.lc .tip{background:#2a2519;border-radius:14px;padding:13px 15px;font-size:15px}.lc .tip b{color:var(--amber)}.lc .wide{height:50px;border-radius:25px;background:var(--c2);font-weight:700;flex:none;display:grid;place-items:center;text-decoration:none;color:var(--text);width:100%}.lc .wide.go{background:var(--amber);color:#101218}
.lc .file{position:absolute;opacity:0;width:1px;height:1px}.lc .src{position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none}`;
const LOOKS = [
  ['Classic', 'pairs', 'center', 'center', 1, 1, '#FFFFFF', '#FFD166'], ['Duet', 'groups', 'left', 'right', 1, 1, '#FFFFFF', '#FFD166'], ['Label', 'pairs', 'center', 'center', 0.95, 0.95, '#0B0B0D', '#0B0B0D'],
  ['Big', 'en', 'left', 'center', 1.45, 1, '#FFFFFF', '#FFD166'], ['Persian', 'fa', 'center', 'center', 1, 1.5, '#FFFFFF', '#FFFFFF'], ['Red', 'pairs', 'left', 'left', 1.05, 1, '#FF3B3B', '#FFFFFF'], ['Soft', 'groups', 'center', 'center', 1, 1, '#A5D8FF', '#FFC2D1']
].map(([name, layout, alignEn, alignFa, sizeEn, sizeFa, enColor, faColor]) => ({ name, style: { layout, alignEn, alignFa, sizeEn, sizeFa, enColor, faColor } }));
const STYLE_KEYS = Object.keys(LOOKS[0].style), STYLE_KEY = 'lyrigo_clipstyle2', MINE_KEY = 'lyrigo_mylook';
const goodStyle = (x) => x && ['pairs', 'groups', 'en', 'fa'].includes(x.layout) && ['alignEn', 'alignFa'].every((k) => ['left', 'center', 'right'].includes(x[k])) && ['enColor', 'faColor'].every((k) => COLORS.some((c) => c[0] === x[k])) && ['sizeEn', 'sizeFa'].every((k) => x[k] >= 0.5 && x[k] <= 1.6);
const readStyle = (key) => { try { const x = JSON.parse(localStorage.getItem(key)); return goodStyle(x) ? x : null; } catch (e) { return null; } };
const keep = (key, x) => { try { localStorage.setItem(key, JSON.stringify(x)); } catch (e) {} };
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const icon = (d, w = 20) => `<svg width="${w}" height="${w}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = { Looks: '<rect x="3" y="2.5" width="9" height="15" rx="2"/><path d="M15 5v10M18 7v6"/>', Text: '<path d="M4 5V4h12v1M10 4v12M7.5 16h5"/>', Song: '<path d="M3 8v4M6.5 5v10M10 7.5v5M13.5 3v14M17 8v4"/>', Video: '<rect x="2" y="5" width="11" height="10" rx="2"/><path d="M13 9l5-3v8l-5-3"/>', x: '<path d="M5 5l10 10M15 5L5 15"/>', play: '<path d="M6 4l10 6-10 6z" fill="currentColor"/>', pause: '<path d="M7 4v12M13 4v12"/>', left: '<path d="M2 4h16M2 10h10M2 16h16"/>', center: '<path d="M2 4h16M5 10h10M2 16h16"/>', right: '<path d="M2 4h16M8 10h10M2 16h16"/>' };
const SIDES = [['left', 'Left'], ['center', 'Middle'], ['right', 'Right']];
let live = null;

/* opts = { lines: [{ en, fa, t, end }], at, to, title, artist, offset, media: File/Blob to start with } */
function open(opts) {
  if (live) live.close();
  if (!document.getElementById('lcCss')) { const st = mk('style'); st.id = 'lcCss'; st.textContent = FONTS; document.head.append(st); }
  const lines = opts.lines.map((l) => ({ ...l, en: l.en || '', fa: l.fa || '' })), O = { match: true, ...(readStyle(STYLE_KEY) || LOOKS[0].style) };
  let title = shortTitle(opts.title), artist = String(opts.artist || ''), a = Math.max(0, Math.min(lines.length - 1, opts.at || 0)), b = Math.max(a, Math.min(lines.length - 1, a + 2, opts.to || a));
  let text = null, moved = {}, view = { z: 1, x: 0.5, y: 0.5 }, trim = null, thumbs = [], tab = 'Looks', sub = 'Show', lang = 'en', palette = 'Light', look = readStyle(STYLE_KEY) ? -1 : 0, mine = readStyle(MINE_KEY);
  let fit = 'song', winAt = 0, vtool = 'trim'; // fit 'song': the lines decide the length, and the person only slides the window
  let busy = false, playing = false, trimming = false, t0 = 0, out = null, url = '', token = 0, build = 0, drag = null, pinch = null, alive = true, media = null, thumbRun = 0, noteTimer = 0;
  const fingers = new Map();
  const host = mk('div'), shade = host.attachShadow({ mode: 'open' }), css = mk('style'); host.id = 'lcHost'; css.textContent = CSS;
  const root = mk('div', 'lc'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Make a video');
  const v = mk('video', 'src'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1;
  const top = mk('div', 'top'), bx = mk('button', 'ic1'), bp = mk('button', 'ic1'), bw = mk('button', '', 'Words'), make = mk('button', 'go', 'Create');
  bx.innerHTML = icon(ICONS.x); bx.setAttribute('aria-label', 'Close'); top.append(bx, bp, bw, mk('span', 'sp'), make);
  const stage = mk('div', 'stage'), cv = mk('canvas'), tag = mk('div', 'tag'), tagText = mk('span'); cv.width = CLIP.W; cv.height = CLIP.H; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Your video with the lines on top');
  tag.append(tagText); tag.hidden = true; tag.setAttribute('aria-live', 'polite'); stage.append(cv, tag);
  const dock = mk('div', 'dock'), nav = mk('div', 'nav'), file = mk('input', 'file'); file.type = 'file'; file.accept = 'video/*,image/*'; file.setAttribute('aria-label', 'Choose a video or photo');
  const page = mk('div', 'page'); page.hidden = true;
  // iOS 26 blurs the top of Home Screen apps unless a solid, full-width, fixed strip touches the top edge. Never
  // center or size this editor with viewport units: on iPhone they are taller than the space the app really gets.
  root.append(mk('div', 'cap'), top, stage, dock, nav, file, v, page); shade.append(css, root); document.body.append(host);
  const ctx = cv.getContext('2d');

  const say = (m, ms = 3200) => { clearTimeout(noteTimer); tag.hidden = !m; tagText.textContent = m || ''; if (m && ms) noteTimer = setTimeout(() => { tag.hidden = true; }, ms); };
  const chosen = () => lines.slice(a, b + 1), hasPersian = () => chosen().some((l) => l.fa.trim()), layoutNow = () => (hasPersian() ? O.layout : 'en');
  const styleOf = () => Object.fromEntries(STYLE_KEYS.map((k) => [k, O[k]]));
  const langs = () => (layoutNow() === 'en' ? ['en'] : layoutNow() === 'fa' ? ['fa'] : ['en', 'fa']);
  const K = (k) => k + (lang === 'en' ? 'En' : 'Fa'), C = () => (lang === 'en' ? 'enColor' : 'faColor');
  const isVideo = () => media === v, clipLen = () => (isVideo() && Number.isFinite(v.duration) ? v.duration : 0), canTrim = () => clipLen() > CLIP.TRIM_MIN + 0.2;

  /* Song timing: line times always come from the song and can't be changed here. */
  function songPlan() {
    const sel = chosen(); if (sel.some((l) => l.t == null)) return null;
    const off = opts.offset || 0, sec = (ms) => (ms - off) / 1000, from = Math.max(0, Math.floor(sec(sel[0].t) - 0.4)), times = sel.map((l) => Math.max(0, sec(l.t) - from));
    if (times[times.length - 1] > CLIP.MAX - 2) return null;
    const last = sel[sel.length - 1], tail = times[times.length - 1], end = Math.min(last.end != null ? sec(last.end) - from : tail + 4, tail + CLIP.HOLD); // a long break after the last line is left out
    return { from, times, ends: sel.map((l, i) => (l.end != null ? sec(l.end) - from : times[i] + 4)), total: Math.max(CLIP.MIN, Math.min(CLIP.MAX, Math.round(end * 10) / 10)) };
  }
  const plan = () => { const s = songPlan(); return s && O.match ? s : { from: null, times: null, total: CLIP.SIMPLE }; };
  const need = () => plan().total;
  const span = () => { const len = clipLen(); if (fit === 'free' && trim) return trim; const from = Math.max(0, Math.min(winAt, len - need())); return { from, to: Math.min(len, from + need()) }; };
  const startAt = () => (isVideo() ? span().from : 0), length = () => (fit === 'free' && trim && isVideo() ? trim.to - trim.from : need());
  const shortClip = () => isVideo() && clipLen() > 0 && !(fit === 'free' && trim) && clipLen() < need() - 0.05; // the clip then repeats
  const late = () => (plan().times || []).filter((t) => t > length() - 1).length;
  const words = (o, list) => clipText({ ...o, layout: hasPersian() ? o.layout : 'en', lines: list, title, artist, times: null });

  async function refresh() {
    const n = ++build, x = await clipText({ ...O, layout: layoutNow(), lines: chosen(), title, artist, times: plan().times && plan().times.map((t, i) => (i ? t : 0)) });
    if (n !== build || busy || !alive) return;
    text = x; for (const k in moved) placeText(text, k, moved[k].x, moved[k].y);
  }
  const changed = () => { look = -1; keep(STYLE_KEY, styleOf()); panel(); refresh(); };

  /* Playing and pausing the preview */
  const now = () => (playing ? (performance.now() - t0) / 1000 : 60);
  function playFrom(t) { playing = true; trimming = false; t0 = performance.now() - t * 1000; if (isVideo()) { v.currentTime = shortClip() ? t % clipLen() : Math.min(startAt() + t, Math.max(0, clipLen() - 0.1)); v.play().catch(() => {}); } showPlay(); }
  function pause() { playing = false; showPlay(); if (isVideo()) v.play().catch(() => {}); }
  function showPlay() { bp.innerHTML = icon(playing ? ICONS.pause : ICONS.play); bp.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
  function loop() {
    if (!alive) return;
    if (!busy && text && media && (!isVideo() || v.readyState >= 2) && page.hidden) {
      const total = length(); let t = now();
      if (playing && t >= total) { playFrom(0); t = 0; }
      else if (!playing && !trimming && isVideo() && !shortClip() && (v.currentTime > span().to || v.currentTime < span().from - 0.5) && !v.seeking) v.currentTime = span().from;
      drawClip(ctx, media, text, trimming || (drag && !drag.bg && drag.far) ? 60 : t, total, view); guides();
      const h = dock.querySelector('.head'); if (h) { h.hidden = !playing; h.style.left = Math.min(100, t / plan().total * 100) + '%'; }
    }
    requestAnimationFrame(loop);
  }

  /* Small builders */
  const btn = (content, label, fn, active) => { const x = mk('button'); if (typeof content === 'string') { if (content.startsWith('<')) x.innerHTML = content; else x.textContent = content; } else x.append(content); if (label) x.setAttribute('aria-label', label); if (active != null) x.setAttribute('aria-pressed', active); x.onclick = () => { if (!busy) fn(); }; return x; };
  const box = (cls, ...kids) => { const d = mk('div', cls); d.append(...kids.flat().filter(Boolean)); return d; };
  const range = (label, min, max, step, value, fn) => { const r = mk('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = value; r.setAttribute('aria-label', label); r.oninput = () => fn(Number(r.value)); return r; };
  const pill = (txt, fn, label) => { const x = btn(txt, label, fn); x.className = 'pillb'; return x; };

  const DOCK = {
    Looks() {
      const strip = box('looks'), all = [...(mine ? [{ name: 'My look', style: mine, own: true }] : []), ...LOOKS];
      all.forEach((k) => {
        const c = mk('canvas'); c.width = 132; c.height = 234; const f = document.createDocumentFragment(); f.append(c, mk('span', '', k.name));
        const on = STYLE_KEYS.every((s) => O[s] === k.style[s]);
        const x = btn(f, '', () => { Object.assign(O, k.style); moved = {}; keep(STYLE_KEY, styleOf()); [...strip.children].forEach((e) => e.setAttribute('aria-pressed', e === x)); x.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); if (!langs().includes(lang)) lang = langs()[0]; refresh(); }, on);
        x.dataset.look = k.name; strip.append(x);
      });
      const p = mk('span', 'plus', '+'), g = document.createDocumentFragment(); g.append(p, mk('span', '', 'Save mine'));
      strip.append(btn(g, 'Save my look', () => { mine = styleOf(); keep(MINE_KEY, mine); panel(); say('Saved as “My look”'); }));
      paintLooks(strip, all); return [strip];
    },
    Text() {
      if (!langs().includes(lang)) lang = langs()[0];
      const subs = [['Show', 'Show'], ['Size', 'Size'], ['Place', 'Place'], ['Color', 'Color']];
      const first = box('rw', sub === 'Show' ? null : (() => { const s = box('seg hot', langs().map((l) => { const x = btn(l === 'en' ? 'EN' : 'فا', l === 'en' ? 'English' : 'Persian', () => { lang = l; panel(); }, lang === l); if (l === 'fa') x.className = 'fa'; return x; })); s.style.flex = '0 0 ' + (langs().length > 1 ? 104 : 56) + 'px'; return s; })(), box('seg', subs.map(([k, n]) => btn(n, '', () => { sub = k; panel(); }, sub === k))));
      if (sub === 'Show') {
        const pic = (rows, name) => { const f = document.createDocumentFragment(); f.append(box('pic', rows.map((r) => mk('i', r ? 'f' : ''))), mk('span', '', name)); return f; };
        return [first, hasPersian() ? box('tiles', [['pairs', [0, 1, 0, 1], 'Line + translation'], ['groups', [0, 0, 1, 1], 'Text, then translation'], ['en', [0, 0], 'Only text'], ['fa', [1, 1], 'Only translation']].map(([k, r, n]) => btn(pic(r, n), '', () => { O.layout = k; moved = {}; changed(); }, O.layout === k))) : mk('p', 'nt c', 'These lines have no Persian yet.')];
      }
      if (sub === 'Size') return [first, range('Text size', 0.5, 1.6, 0.05, O[K('size')], (n) => { O[K('size')] = n; look = -1; keep(STYLE_KEY, styleOf()); refresh(); }), mk('p', 'nt c', (lang === 'en' ? 'English' : 'Persian') + ' only. The other text keeps its size.')];
      if (sub === 'Place') return [first, box('rw', box('seg', SIDES.map(([s, n]) => btn(icon(ICONS[s]), n, () => { O[K('align')] = s; for (const k in moved) if (k === lang || k[0] === 'p') moved[k] = { y: moved[k].y }; changed(); }, O[K('align')] === s))), pill('Reset', () => { moved = {}; panel(); refresh(); }, 'Reset positions')), mk('p', 'nt c', 'Or drag any text on the video to move it.')];
      return [first, box('seg', Object.keys(PALETTES).map((n) => btn(n + ' colors', '', () => { palette = n; panel(); }, palette === n))), box('sw', PALETTES[palette].map(([c, n]) => { const x = btn('', n, () => { O[C()] = c; changed(); }, O[C()] === c); x.style.background = c; if (n === 'Black') x.className = 'dark'; return x; }))];
    },
    Song() {
      const s = songPlan(), pick = pill(`${b - a + 1} ${b === a ? 'line' : 'lines'}`, () => pickLines(), 'Choose lines');
      if (!s) return [mk('p', 'nt c', 'These lines have no song timing, so they all appear together.'), box('rw', mk('span', 'sp'), pick)];
      const chips = box('chips', chosen().map((l, i) => { const x = btn(l.en || l.fa, '', () => { playFrom(Math.max(0, O.match ? s.times[i] - 0.3 : 0)); }, null); x.style.left = s.times[i] / s.total * 100 + '%'; x.style.width = Math.max(8, (Math.min(s.ends[i], s.total) - s.times[i]) / s.total * 100 - 1) + '%'; if (O.match && s.times[i] > length() - 1) x.className = 'out'; return x; }));
      const w = Math.max(280, dock.clientWidth - 24), n = Math.floor(w / 5), wave = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); wave.setAttribute('class', 'wave'); wave.setAttribute('aria-hidden', 'true');
      wave.innerHTML = Array.from({ length: n }, (_, i) => { const t = i / n * s.total, h = 6 + 28 * Math.abs(Math.sin(i * 0.37) * Math.sin(i * 0.11 + 1)) * (0.6 + 0.4 * Math.abs(Math.sin(i * 2.3))); return `<rect x="${i * 5}" y="${19 - h / 2}" width="3" height="${h}" rx="1.5" fill="${s.times.some((x, k) => t >= x && t <= s.ends[k]) ? '#F2B33D' : '#4A5064'}"/>`; }).join('');
      return [box('song', chips, wave, mk('i', 'head')), box('rw', box('seg hot', btn('Follow the song', '', () => { O.match = true; panel(); refresh(); playFrom(0); }, O.match), btn('All at once', '', () => { O.match = false; panel(); refresh(); playFrom(0); }, !O.match)), pick), mk('p', 'nt c', O.match ? `Song ${mmss(s.from)} to ${mmss(s.from + s.total)}. Tap a line to see its moment.` : `All lines appear together, ${CLIP.SIMPLE} s.`)];
    },
    Video() {
      const change = pill('Change', () => file.click(), 'Change the video or photo'), zoom = [box('rw', mk('span', 'nt', 'Zoom'), range('Picture zoom', 1, 3, 0.05, view.z, (n) => { view.z = n; })), mk('p', 'nt c', 'Drag the picture to move it, or pinch to zoom.')];
      if (!isVideo()) return [box('rw', lengthNote(), change), ...zoom];
      const tool = (name, on, fn) => btn(name, '', () => { fn(); panel(); }, on), trims = vtool === 'trim';
      const first = box('rw', box('seg hot', tool('Song length', trims && fit === 'song', () => { vtool = 'trim'; winAt = span().from; fit = 'song'; trim = null; playFrom(0); }), canTrim() && tool('Free length', trims && fit === 'free', () => { vtool = 'trim'; trim = { ...span() }; fit = 'free'; }), tool('Zoom', !trims, () => { vtool = 'zoom'; })), change);
      return trims ? [first, ...trimBar()] : [first, ...zoom];
    }
  };
  function panel() {
    if (page.hidden && dock.contains(shade.activeElement)) shade.activeElement.blur();
    dock.replaceChildren(...DOCK[tab]());
    nav.replaceChildren(...Object.keys(DOCK).map((n) => btn(icon(ICONS[n]) + n, '', () => { tab = n; panel(); }, tab === n)));
  }
  async function paintLooks(strip, all) {
    const run = ++thumbRun, one = [...strip.children];
    for (let i = 0; i < all.length; i++) {
      const t = await words(all[i].style, chosen().slice(0, 2)); if (run !== thumbRun || !alive || !media || busy) return;
      const big = mk('canvas'); big.width = CLIP.W; big.height = CLIP.H; if (isVideo() && v.readyState < 2) return;
      drawClip(big.getContext('2d'), media, { ...t, foot: mk('canvas') }, 60, 10, view.z ? { ...view } : view);
      const c = one[i].querySelector('canvas').getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(big, 0, 0, 132, 234);
    }
  }

  // Says in words and color whether the length suits the lines.
  function lengthNote() {
    const note = mk('p', 'nt len'); note.style.flex = '1'; note.setAttribute('aria-live', 'polite');
    note.show = () => {
      const p = plan(), n = b - a + 1, len = length(), d = len - p.total, missing = late(); let kind = 'good', t;
      if (shortClip()) { kind = 'warn'; t = `Your clip is ${clipLen().toFixed(1)} s, the lines need ${p.total.toFixed(1)} s. It will repeat.`; }
      else if (!p.times) { kind = ''; t = `${len.toFixed(1)} s. All lines show together.`; }
      else if (Math.abs(d) < 0.15) t = `Perfect length: ${len.toFixed(1)} s. ${n === 1 ? 'Your line fills' : `All ${n} lines fill`} the video.`;
      else if (d > 0) { kind = 'long'; t = `${len.toFixed(1)} s: ${d.toFixed(1)} s too long, no new words at the end.`; }
      else { kind = 'warn'; t = `${len.toFixed(1)} s: ${(-d).toFixed(1)} s too short, ${missing ? (missing === 1 ? 'the last line is missing.' : missing + ' lines are missing.') : 'the last line is cut.'}`; }
      note.textContent = t; note.className = 'nt len ' + kind;
    };
    note.show(); return note;
  }
  function trimBar() {
    const len = clipLen(), free = fit === 'free', bar = mk('div', 'trim' + (free ? '' : ' fixed')), film = mk('div', 'film'), win = mk('div', 'win'), marks = mk('div', 'marks'), h1 = mk('div', 'grip'), h2 = mk('div', 'grip end'), note = lengthNote();
    thumbs.forEach((c) => film.append(c)); win.append(marks); if (free) win.append(h1, h2); bar.append(film, win);
    const least = Math.min(CLIP.TRIM_MIN, len), most = Math.min(CLIP.TRIM_MAX, len);
    const show = () => {
      const s = span(), w = s.to - s.from; win.style.left = s.from / len * 100 + '%'; win.style.width = w / len * 100 + '%'; note.show();
      marks.replaceChildren(...(shortClip() ? [] : (plan().times || []).map((t, i) => { if (t > w - 0.5) return null; const m = mk('i', '', String(i + 1)); m.style.left = (i ? t / w * 100 : 0) + '%'; return m; }).filter(Boolean)));
      h1.setAttribute('aria-valuenow', s.from.toFixed(1)); h2.setAttribute('aria-valuenow', s.to.toFixed(1)); win.setAttribute('aria-valuenow', s.from.toFixed(1));
    };
    const move = (what, t) => {
      const s = { ...span() }, w = s.to - s.from;
      if (what === 'from') { s.from = Math.max(0, s.to - most, Math.min(s.to - least, t)); if (Math.abs(s.to - s.from - need()) < 0.35 && s.to >= need()) s.from = s.to - need(); }
      else if (what === 'to') { s.to = Math.min(len, s.from + most, Math.max(s.from + least, t)); if (Math.abs(s.to - s.from - need()) < 0.35 && s.from + need() <= len) s.to = s.from + need(); } // snaps to the perfect length
      else { s.from = Math.max(0, Math.min(len - w, t)); s.to = s.from + w; }
      if (free) trim = s; else winAt = s.from;
      show(); if (!v.seeking) v.currentTime = what === 'to' ? s.to - 0.05 : s.from;
    };
    let grab = null; const time = (e) => { const r = bar.getBoundingClientRect(); return (e.clientX - r.left) / r.width * len; };
    bar.onpointerdown = (e) => {
      if (busy) return; const t = time(e), s = span(), px = len / bar.getBoundingClientRect().width, d1 = Math.abs(t - s.from), d2 = Math.abs(t - s.to);
      if (free) grab = Math.min(d1, d2) < 26 * px ? { what: d1 <= d2 ? 'from' : 'to', off: (d1 <= d2 ? s.from : s.to) - t } : t > s.from && t < s.to ? { what: 'all', off: s.from - t } : null;
      else if (!shortClip()) { grab = { what: 'all', off: t > s.from && t < s.to ? s.from - t : -(s.to - s.from) / 2 }; }
      if (grab) { try { bar.setPointerCapture(e.pointerId); } catch (x) {} v.pause(); trimming = true; playing = false; showPlay(); move(grab.what, t + grab.off); }
    };
    bar.onpointermove = (e) => { if (grab) move(grab.what, time(e) + grab.off); };
    bar.onpointerup = bar.onpointercancel = () => { if (grab) { grab = null; playFrom(0); } };
    for (const [h, what, name] of free ? [[h1, 'from', 'Start of the video'], [h2, 'to', 'End of the video']] : [[win, 'all', 'Part of your clip']]) { h.tabIndex = 0; h.setAttribute('role', 'slider'); h.setAttribute('aria-label', name); h.setAttribute('aria-valuemin', 0); h.setAttribute('aria-valuemax', len.toFixed(1)); h.onkeydown = (e) => { const d = { ArrowLeft: -0.5, ArrowRight: 0.5 }[e.key]; if (d && !busy) { e.preventDefault(); move(what, span()[what === 'to' ? 'to' : 'from'] + d); } }; }
    show(); return [bar, shortClip() && b > a ? box('rw', note, pill('Fewer lines', () => pickLines())) : note];
  }

  /* Pages on top */
  function sheet(name, ...kids) { const d = btn('Done', '', () => { page.hidden = true; panel(); refresh(); if (isVideo()) v.play().catch(() => {}); }); d.className = 'done'; page.replaceChildren(box('ph', mk('h2', '', name), d), ...kids); page.hidden = false; page.scrollTop = 0; }
  let startNote = null;
  function pickLines(first) {
    const list = lines.map((l, i) => { const f = document.createDocumentFragment(); f.append(l.en); if (l.fa) f.append(mk('span', 'fa', l.fa)); const x = btn(f, '', () => {
      if (i >= a && i <= b) { if (a === b) return; if (i === a) a++; else if (i === b) b--; else a = b = i; } else if (i === a - 1 && b - a < 2) a = i; else if (i === b + 1 && b - a < 2) b = i; else a = b = i;
      moved = {}; trim = null; fit = 'song'; list.forEach((e, k) => e.setAttribute('aria-pressed', k >= a && k <= b)); }, i >= a && i <= b); x.className = 'row'; return x; });
    sheet('Choose 1–3 lines', mk('p', 'nt', 'Lines must be next to each other.'), box('list', list));
    if (first) { // opening the editor: lines first, then the picture
      const go = btn('Choose a video or photo', '', () => file.click()), no = page.querySelector('.done'); go.className = 'wide go'; no.textContent = 'Cancel'; no.className = 'pillb'; no.onclick = () => { if (!busy) close(); };
      startNote = mk('p', 'nt c', 'It stays on this device. Videos lose their sound.'); startNote.setAttribute('aria-live', 'polite'); page.append(startNote, go);
    }
    setTimeout(() => list[a] && list[a].scrollIntoView({ block: 'center' }), 30);
  }
  bw.onclick = () => {
    if (busy) return;
    const area = (label, value, set, fa) => { const l = mk('label', 'fld', label), t = mk('textarea', fa ? 'fa' : ''); t.rows = fa == null ? 1 : 2; t.maxLength = 260; t.value = value; t.oninput = () => set(t.value.replace(/\n/g, ' ')); l.append(t); return l; };
    sheet('Edit words', ...chosen().flatMap((l, i) => [area(`Line ${i + 1}`, l.en, (x) => { l.en = x; }, false), area(`Line ${i + 1}, translation`, l.fa, (x) => { l.fa = x; }, true)]), area('Song name', title, (x) => { title = x.trim(); }), area('Artist', artist, (x) => { artist = x.trim(); }));
  };

  /* Fingers: a text moves by itself, the picture moves under it, two fingers zoom. A tap opens the text's tools. */
  const point = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * CLIP.W / r.width, y: (e.clientY - r.top) * CLIP.H / r.height }; };
  const hit = (p) => { let best = null, bd = 1e9; for (const it of text.items) { const dx = Math.abs(p.x - it.at.x) - it.w / 2, dy = Math.abs(p.y - it.at.y) - it.h / 2; if (dx < 24 && dy < 24) { const d = Math.abs(p.y - it.at.y) / it.h; if (d < bd) { bd = d; best = it; } } } return best; };
  const dims = () => (isVideo() ? [v.videoWidth, v.videoHeight] : [media.pic.width, media.pic.height]);
  const pan = (dx, dy) => { const [w, h] = dims(), [, , sw, sh] = cropOf(w, h, view); view.x -= dx / CLIP.W * sw / w; view.y -= dy / CLIP.H * sh / h; cropOf(w, h, view); };
  const two = () => { const [p, q] = [...fingers.values()]; return { d: Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)), x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; };
  cv.addEventListener('pointerdown', (e) => {
    if (busy || !text || !media) return; const p = point(e); fingers.set(e.pointerId, p); try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    if (fingers.size === 2) { drag = null; pinch = { ...two(), z: view.z }; return; } if (fingers.size > 2) return;
    const it = hit(p); drag = it ? { id: it.id, dx: it.at.x - p.x, dy: it.at.y - p.y, x0: p.x, y0: p.y, fa: p.y - (it.at.y - it.h / 2) > it.faFrom } : { bg: true, x: p.x, y: p.y };
  });
  cv.addEventListener('pointermove', (e) => {
    if (busy || !fingers.has(e.pointerId)) return; const p = point(e); fingers.set(e.pointerId, p);
    if (pinch && fingers.size === 2) { const n = two(); view.z = Math.max(1, Math.min(3, pinch.z * n.d / pinch.d)); pan(n.x - pinch.x, n.y - pinch.y); pinch.x = n.x; pinch.y = n.y; return; }
    if (!drag) return; if (drag.bg) { pan(p.x - drag.x, p.y - drag.y); drag.x = p.x; drag.y = p.y; return; }
    if (!drag.far && Math.hypot(p.x - drag.x0, p.y - drag.y0) < 14) return; drag.far = true;
    const it = text.items.find((i) => i.id === drag.id); if (!it) return; placeText(text, drag.id, p.x + drag.dx, p.y + drag.dy); moved[drag.id] = { ...it.at };
  });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, (e) => {
    if (!fingers.delete(e.pointerId)) return; const d = drag; if (pinch && tab === 'Video') panel(); pinch = null; drag = null;
    if (n === 'pointerup' && d && !d.bg && !d.far) { lang = d.fa ? 'fa' : 'en'; tab = 'Text'; if (sub === 'Show') sub = 'Color'; if (playing) pause(); panel(); }
  });
  function guides() {
    const it = drag && drag.far && text.items.find((i) => i.id === drag.id); if (!it) return;
    ctx.lineWidth = 3; ctx.setLineDash([12, 10]); ctx.strokeStyle = '#F2B33D'; ctx.strokeRect(it.at.x - it.w / 2 - 12, it.at.y - it.h / 2 - 12, it.w + 24, it.h + 24);
    if (it.at.x === CLIP.W / 2) { ctx.beginPath(); ctx.moveTo(CLIP.W / 2, 0); ctx.lineTo(CLIP.W / 2, CLIP.H); ctx.stroke(); } ctx.setLineDash([]);
  }

  async function load(f) {
    if (busy) return; const me = ++token; say('Opening…', 0); if (startNote) startNote.textContent = 'Opening…';
    try {
      const photo = f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(f.name || ''); let next = v; if (photo) { next = await openPhoto(f); v.pause(); } else await openClip(v, f);
      if (me !== token || !alive) return;
      media = next; trim = null; fit = 'song'; winAt = 0; vtool = 'trim'; thumbs = []; view = { z: 1, x: 0.5, y: 0.5 }; fingers.clear(); if (isVideo()) v.play().catch(() => {}); await refresh(); say(''); if (startNote) { startNote = null; page.hidden = true; } panel();
      if (isVideo()) clipThumbs(v.src, clipLen(), 8, (i, c) => { thumbs[i] = c; const film = dock.querySelector('.film'); if (film && !trimming) film.append(c); }, () => alive && me === token);
    } catch (e) { if (me === token) { say(e.message, 6000); if (startNote) { startNote.textContent = e.message; startNote.classList.add('warn'); } } }
    file.value = '';
  }
  file.onchange = () => { if (file.files[0]) load(file.files[0]); };
  bp.onclick = () => { if (!busy) { if (playing) pause(); else playFrom(0); } };

  make.onclick = async () => {
    if (busy || !text || !media) return;
    const p = plan(), total = length(); busy = true; playing = false; trimming = false; showPlay(); drag = pinch = null; fingers.clear(); say(`Creating, keep this open for ${Math.ceil(total)} s`, 0);
    const lock = (x) => root.querySelectorAll('button,input').forEach((e) => { e.disabled = x; }); lock(true);
    try {
      out = await recordClip(cv, media, text, startAt(), total, view, (n) => { make.textContent = Math.round(n * 100) + '%'; }); if (!alive) return;
      if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(out.blob); busy = false; lock(false); result(p, total); say('');
    } catch (e) { busy = false; lock(false); say(e.message, 7000); }
    make.textContent = 'Create'; if (isVideo()) v.play().catch(() => {});
  };
  function result(p, total) {
    const r = mk('video', 'out1'); r.controls = r.loop = r.muted = r.playsInline = true; r.setAttribute('playsinline', ''); r.src = url;
    const f = new File([out.blob], 'Lyrigo.' + out.ext, { type: out.blob.type }), can = !opts.preview && navigator.canShare && navigator.canShare({ files: [f] }), tip = mk('div', 'tip');
    if (p.times) tip.append('In Instagram, add this song and start it at ', mk('b', '', mmss(p.from)), '. The lines will follow the singing.');
    let act; if (can) { act = btn('Share or save', '', () => navigator.share({ files: [f] }).catch(() => {})); act.className = 'wide go'; } else if (!opts.preview) { act = mk('a', 'wide go', 'Download'); act.href = url; act.download = 'Lyrigo.' + out.ext; }
    sheet('Your video is ready', ...[r, p.times && tip, act, opts.preview && mk('p', 'nt c', 'This is a preview, so sharing is off here. It works in Lyrigo.'), mk('p', 'nt c', `${total.toFixed(total % 1 ? 1 : 0)} s, ${(out.blob.size / 1e6).toFixed(1)} MB`)].filter(Boolean)); r.play().catch(() => {});
  }
  const seen = () => { if (!document.hidden && alive && isVideo() && !busy) v.play().catch(() => {}); }; document.addEventListener('visibilitychange', seen);
  function close() { if (!alive) return; alive = false; live = null; document.removeEventListener('visibilitychange', seen); v.pause(); if (v.src) URL.revokeObjectURL(v.src); v.removeAttribute('src'); v.load(); if (url) URL.revokeObjectURL(url); host.remove(); if (opts.onClose) opts.onClose(); }
  bx.onclick = () => { if (!busy) close(); };
  showPlay(); refresh().then(() => { panel(); if (opts.media) load(opts.media).then(() => { if (opts.hint && media && alive) say(opts.hint, 6000); }); else pickLines(true); if (!clipType()) { say('This browser can’t make videos. On iPhone, update iOS and use Safari.', 0); if (startNote) startNote.textContent = tagText.textContent; } }); loop();
  live = { close, load, state: () => ({ text, moved, view, O, plan: plan(), song: songPlan(), trim, length: length(), out, a, b, lang, tab, sub, playing, title, mine, fit, need: need(), start: startAt(), short: shortClip() }) };
}
window.LyrigoClip = { open, close: () => live && live.close(), state: () => live && live.state() };
})();
