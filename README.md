<p align="center">
  <img src="docs/banner.jpg" alt="Lyrigo: Music says what words can’t" width="100%">
</p>

<p align="center">
  Synced lyrics for whatever you play on Spotify, with a natural Persian translation under every line.<br>
  Built to learn English and French from the songs you already love, on the bus, in the metro, anywhere.
</p>

<p align="center">
  <a href="https://lyrigo.pages.dev/?demo"><b>▶ Try the demo</b></a> with invented songs: no Spotify and no sign-in needed.
</p>

<p align="center">
  <img alt="iPhone app" src="https://img.shields.io/badge/iPhone-Home%20Screen%20app-F2B33D?style=flat-square">
  <img alt="Free" src="https://img.shields.io/badge/cost-free-101218?style=flat-square">
  <img alt="No framework" src="https://img.shields.io/badge/vanilla-HTML%20%C2%B7%20CSS%20%C2%B7%20JS-EDEDF2?style=flat-square">
</p>

---

## ✨ Why Lyrigo

Most lyrics apps only show the words. Lyrigo shows **what they mean**, line by line, in sync with the music, so every song becomes a small language lesson. Spotify keeps playing as usual; Lyrigo simply follows along.

## 📱 A quick look

<p align="center"><img src="docs/screens.jpg" alt="Start, lyrics in sync, hold a line, share as image, My lines" width="100%"></p>
<p align="center"><img src="docs/more.jpg" alt="Welcome tour, cover card style, favorites, settings" width="85%"></p>

<sub>Screens use a made-up demo song.</sub>

## 🎧 Features

**Lyrics and translation**
- Detects the song playing on Spotify automatically (no microphone)
- Synced lyrics from [LRCLIB](https://lrclib.net), with a per-song sync adjuster (−0.5 s / +0.5 s)
- Formal Persian translation for English and French songs, shown under each line
- Tap any line to jump there; repeat a single line; go back 5 seconds

**Learn while you listen**
- **Hold a line** to open a small menu: save it, or share it
- **My lines:** your saved lines, ready to review; tap one to hear that exact moment again
- **Practice mode:** the lyrics are blurred, so you read the Persian, guess the line, then tap to reveal it
- **Line progress fill:** the current line fills with yellow as it’s sung, karaoke style

**Share a line**
- Two card styles: **Cover card** and **Big quote**, switched with ‹ ›
- **Original** or **Original + Persian**, with each translation right under its line
- Pick **1–3 lines** next to each other; story size (1080 × 1920), ready for Instagram or WhatsApp

**Your music**
- **Favorites:** save songs with ♥, then tap one to play it on Spotify; **Play all** and **Shuffle** too
- **Up next:** your Spotify queue, with songs prepared in advance so they open instantly
- **Offline:** songs you’ve played keep their lyrics and Persian on the phone, so your favorites work without internet

**Look and feel**
- **Cover glow:** the background takes a soft colour from each album cover
- Floating menu, sliding song names, adjustable text size
- A short **welcome tour** after the first login
- Installs on the iPhone Home Screen like a native app

## 🧭 How it works

```mermaid
flowchart LR
    S[Spotify<br/>now playing] --> A[Lyrigo app]
    L[LRCLIB<br/>synced lyrics] --> A
    A -- lines --> F[Cloudflare<br/>Pages Function]
    F -- cached? --> K[(KV cache)]
    F -- new song --> G[Google Gemini<br/>Persian translation]
    F --> A
```

1. The app asks Spotify what’s playing about once a second and keeps its own clock in between, so lyrics move smoothly.
2. It fetches time-stamped lyrics from LRCLIB.
3. It sends the lines to a small server function, which translates them with Gemini and keeps complete translations in a shared cache, so the same lyrics are normally translated only **once**. The cache name is made from the lyrics themselves, so a song can never get another text's translation.
4. Everything is saved on the phone too, so a song you’ve heard opens instantly next time, even offline.

## 🔒 Privacy

- No Lyrigo account, no tracking and no ads.
- Only the lyric lines are sent to the AI, not the song title, the artist or anything about you.
- Spotify sign-in uses **PKCE**, so there’s no client secret, and your Spotify token stays on your phone.
- The translation function only accepts requests from signed-in Spotify users, which protects the free AI quota.
- The Gemini API key lives only in Cloudflare as an encrypted secret. **It is never in this repository or in the app.**
- Favorites, saved lines and settings stay on your own device. If you turn on **Sync devices**, your favorites and saved lines are also kept online under a random private code, without your name, email or Spotify account, and you can delete them at any time.

## 🛠️ Built with

| Part | Tech |
|---|---|
| App | Plain HTML, CSS and JavaScript (`public/`), installable web app (PWA) with a service worker |
| Online API | Cloudflare Pages Functions (`functions/api/`) + Cloudflare KV cache |
| Local version | `server.js` (Node.js, no dependencies) |
| Lyrics | [LRCLIB](https://lrclib.net) |
| Translation | Google Gemini API (free tier), with automatic fallback between models |
| Music | Spotify Web API |

```
public/            the app (index.html, app.js, sw.js, icons)
functions/api/     online API: lyrics, translation, cache, device sync
shared/            lyrics and translation code used by both versions
server.js          the same API, for running on your own computer
tests/             automatic tests (npm install, then npm test)
wrangler.jsonc     Cloudflare Pages settings
*.bat              one-click helpers for Windows
docs/              screenshots and poster
```

## 🚀 Run your own copy

You need free accounts at **Spotify for Developers**, **Google AI Studio** and **Cloudflare**, plus [Node.js](https://nodejs.org).

1. **Spotify:** create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). Add these Redirect URIs: `http://127.0.0.1:5173/callback` and `https://<your-site>.pages.dev/callback`. Put your Client ID in `DEFAULT_CLIENT_ID` at the top of `public/app.js`.
2. **Gemini:** create an API key in [Google AI Studio](https://aistudio.google.com) and save it in a file named `.gemini-key` in the project folder. This file is ignored by Git.
3. **Try it locally:** double-click `Start Lyrigo.bat`. It opens at http://127.0.0.1:5173.
4. **Put it online:** run `1 - Connect Cloudflare.bat` once, then `2 - Put Lyrigo online.bat` whenever you want to publish.
5. **On iPhone:** open your site in Safari → Share → **Add to Home Screen**.

> **Good to know**
> - Spotify apps in Development Mode work for the owner plus up to 5 users you add in the dashboard (User Management).
> - Playback control (play, pause, skip, playing favourites) needs **Spotify Premium**. Lyrics and translation work for everyone.
> - Some songs aren’t in LRCLIB yet, or only have lyrics without timing.

## 🖼️ Share it

A story-size poster is in [`docs/poster.jpg`](docs/poster.jpg).

## 🙏 Credits

- Lyrics: [LRCLIB](https://lrclib.net), a free community lyrics library
- Translation: Google Gemini
- Tagline inspired by Victor Hugo: *“Music expresses that which cannot be said and on which it is impossible to be silent.”*

---

<p align="center"><sub>Fait avec ❤️ à Montréal</sub></p>
