// Lyrigo demo (/?demo): invented songs, no sound, no Spotify and no sign-in, so anyone can try the app.
// The lyrics and their Persian were written for Lyrigo. Times are in seconds.
const DEMO_SONGS = [
  { id: 'demo1', name: 'Nuit Étoilée', artist: 'Lyrigo Demo', dur: 44, glow: '130,58,48', cover: ['#E0564A', '#7A2B5E', '#F2B33D'], lines: [
    [3, 'Dans la rue sous la pluie', 'در خیابان، زیر باران'],
    [8, 'Je marche seul dans la nuit', 'در شب، تنها قدم می‌زنم'],
    [13, 'Les étoiles me parlent', 'ستارگان با من سخن می‌گویند'],
    [18, 'Et je n’ai plus peur', 'و دیگر نمی‌ترسم'],
    [23, 'Ton nom danse dans le vent', 'نامت در باد می‌رقصد'],
    [28, 'Comme une chanson d’hier', 'همچون ترانه‌ای از دیروز'],
    [33, 'Le matin viendra bientôt', 'صبح به‌زودی خواهد آمد'],
    [38, 'Et la ville chantera', 'و شهر آواز خواهد خواند']] },
  { id: 'demo2', name: 'Last Train Light', artist: 'Lyrigo Demo', dur: 42, glow: '46,84,140', cover: ['#2F6FB5', '#1B2A5C', '#BFE3FF'], lines: [
    [3, 'The city sleeps, but my heart is awake', 'شهر خفته است، اما قلب من بیدار است'],
    [9, 'I follow the light of the last train', 'نور آخرین قطار را دنبال می‌کنم'],
    [15, 'Snow is falling on every street', 'بر هر خیابان برف می‌بارد'],
    [21, 'And your voice keeps me warm', 'و صدای تو مرا گرم نگه می‌دارد'],
    [27, 'Until the morning finds us here', 'تا آنکه صبح ما را اینجا بیابد'],
    [34, 'I will not let the music end', 'نخواهم گذاشت موسیقی پایان یابد']] }
];
function demoCover([a, b, c]) {
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="205" cy="105" r="52" fill="${c}"/></svg>`);
}
// The same shape as a song from Spotify, so the rest of the app doesn't know the difference.
const DEMO_ITEMS = DEMO_SONGS.map((s) => ({ id: s.id, name: s.name, type: 'track', duration_ms: s.dur * 1000, artists: [{ name: s.artist }], album: { name: 'Demo', images: [{ url: demoCover(s.cover) }] } }));
function demoData(s) {
  const stamp = (t) => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}.00]`;
  return { ly: { syncedLyrics: s.lines.map(([t, en]) => stamp(t) + en).join('\n') }, tr: { lines: s.lines.map(([, , fa], i) => ({ i, fa })) }, gl: s.glow };
}
