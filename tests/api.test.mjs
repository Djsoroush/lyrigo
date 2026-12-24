// The online API with pretend services: nothing here reaches Spotify, LRCLIB or Gemini.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cacheKey } from '../shared/lyrics.mjs';

const { onRequest } = await import('../functions/api/%5B%5Broute%5D%5D.js');
const real = globalThis.fetch;
test.after(() => { globalThis.fetch = real; });

function setup({ login = 200, lrclib, gemini } = {}) {
  const kv = new Map(), prompts = [];
  const env = { GEMINI_KEY: 'x', CACHE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } };
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.includes('api.spotify.com')) return new Response('{}', { status: login });
    if (url.includes('lrclib.net')) return lrclib(url);
    if (url.includes('generativelanguage')) {
      const prompt = JSON.parse(opts.body).contents[0].parts[0].text; prompts.push(prompt);
      const lines = prompt.split('Lines:\n')[1].split('\n').map((l) => l.replace(/^\d+: /, ''));
      const rows = (gemini || ((all) => all.map((t, i) => ({ i, fa: 'fa ' + t }))))(lines, prompts.length);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lines: rows }) }] } }] }));
    }
    throw new Error('unexpected ' + url);
  };
  const translate = async (body) => { const r = await onRequest({ env, request: new Request('https://x/api/translate', { method: 'POST', body: JSON.stringify(body) }) }); return { status: r.status, ...(await r.json()) }; };
  const lyrics = async () => (await onRequest({ env, request: new Request('https://x/api/lyrics?track_name=a&artist_name=b') })).status;
  return { kv, prompts, translate, lyrics };
}

test('a wrong text can never replace the translation of the real lyrics', async () => {
  const s = setup();
  await s.translate({ trackId: 'song', lines: ['wrong', 'text'] });
  const good = await s.translate({ trackId: 'song', lines: ['real', 'words'] });
  assert.deepEqual(good.lines.map((l) => l.fa), ['fa real', 'fa words']);
});
test('the same lyrics are translated once and then come from the shared cache', async () => {
  const s = setup();
  await s.translate({ lines: ['one', 'two'] });
  const again = await s.translate({ lines: ['one', 'two'] });
  assert.equal(again.cached, true); assert.equal(s.prompts.length, 1);
});
test('lines the AI skipped are asked again', async () => {
  const s = setup({ gemini: (all, n) => (n === 1 ? all.slice(0, 1) : all).map((t, i) => ({ i, fa: 'fa ' + t })) });
  const r = await s.translate({ lines: ['a', 'b', 'c'] });
  assert.deepEqual(r.lines.map((l) => [l.i, l.fa]), [[0, 'fa a'], [1, 'fa b'], [2, 'fa c']]); assert.equal(r.complete, true);
});
test('an incomplete translation is given but not saved for everyone', async () => {
  const s = setup({ gemini: (all) => (all[0] === 'a' ? [{ i: 0, fa: 'x' }] : [{ i: 0, fa: '' }]) });
  const r = await s.translate({ lines: ['a', 'b'] });
  assert.equal(r.complete, false); assert.equal(r.lines.length, 1); assert.equal(s.kv.size, 0);
});
test('very long songs are translated to the last line', async () => {
  const s = setup();
  const r = await s.translate({ lines: Array.from({ length: 330 }, (_, i) => 'line ' + i) });
  assert.equal(r.lines.length, 330); assert.equal(r.lines[329].fa, 'fa line 329'); assert.equal(s.prompts.length, 3);
});
test('nothing from Spotify is sent to the AI', async () => {
  const s = setup();
  await s.translate({ title: 'SPOTIFY TITLE', artist: 'SPOTIFY ARTIST', lines: ['hello'] });
  assert.doesNotMatch(s.prompts[0], /SPOTIFY/); assert.match(s.prompts[0], /0: hello/);
});
test('translation needs a Spotify sign-in and a normal size', async () => {
  assert.equal((await setup({ login: 401 }).translate({ lines: ['a'] })).status, 401);
  assert.equal((await setup().translate({ lines: ['a'], title: 'x'.repeat(300000) })).status, 413);
});
test('a failing lyrics service is not reported as "no lyrics"', async () => {
  assert.equal(await setup({ lrclib: () => new Response('', { status: 503 }) }).lyrics(), 502);
  assert.equal(await setup({ lrclib: (u) => (u.includes('/get') ? new Response('', { status: 404 }) : new Response('[]')) }).lyrics(), 404);
});
test('the local server and the online API share one key format', async () => {
  assert.match(await cacheKey(['a'], 'fa'), /^fa:v2:[0-9a-f]{64}$/);
  assert.match(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8'), /shared\/lyrics\.mjs/);
});
