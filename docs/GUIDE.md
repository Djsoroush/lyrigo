# Lyrigo guide

[Back to the main page](../README.md)

## All features

**Lyrics and translation**
- Finds the song playing on Spotify by itself, without a microphone
- Synced lyrics from [LRCLIB](https://lrclib.net), with a sync adjuster for each song (−0.5 s / +0.5 s)
- Formal Persian translation for English and French songs, under each line
- Tap a line to jump there, repeat one line, or go back 5 seconds

**Learning**
- **Practice mode:** the lyrics are blurred, so you read the Persian, guess the line, then tap to reveal it
- **My lines:** hold a line to save it; tap a saved line to hear that moment again
- **Line progress fill:** the current line fills with yellow as it is sung

**Sharing**
- **Image:** two card styles, 1 to 3 lines, original or original + Persian, in story size (1080 × 1920)
- **Video:** lines on your own clip or photo (720 × 1280, without sound), with ready-made looks, colors, text sizes and the song's own timing. When it is ready, Lyrigo says at which second to start the song in Instagram. The clip never leaves the phone.

**Your music**
- **Favorites:** save songs and play them on Spotify, one by one or all together
- **Up next:** your Spotify queue, prepared in advance
- **Offline:** favorites keep their lyrics and Persian on the phone
- **Sync devices:** the same favorites and lines on phone and computer, joined with one private code

## Run your own copy

You need free accounts at **Spotify for Developers**, **Google AI Studio** and **Cloudflare**, plus [Node.js](https://nodejs.org).

1. **Spotify:** create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). Add these Redirect URIs: `http://127.0.0.1:5173/callback` and `https://<your-site>.pages.dev/callback`. Put your Client ID in `DEFAULT_CLIENT_ID` at the top of `public/app.js`.
2. **Gemini:** create an API key in [Google AI Studio](https://aistudio.google.com) and save it in a file named `.gemini-key` in the project folder. This file is ignored by Git.
3. **Try it locally:** double-click `Start Lyrigo.bat`. It opens at http://127.0.0.1:5173.
4. **Put it online:** run `1 - Connect Cloudflare.bat` once, then `2 - Put Lyrigo online.bat` whenever you want to publish.
5. **On iPhone:** open your site in Safari → Share → **Add to Home Screen**.

> **Good to know**
> - A personal Spotify app works for up to 5 people, added in the dashboard (User Management).
> - Spotify ends each sign-in after 6 months. Lyrigo then asks you to connect again, and keeps your favorites and saved lines.
> - Playback control (play, pause, skip, playing favourites) needs **Spotify Premium**. Lyrics and translation work for everyone.
> - Some songs aren’t in LRCLIB yet, or only have lyrics without timing.

## Project files

```
public/            the app (index.html, app.js, clip.js for videos, demo.js, sw.js, icons, fonts)
functions/api/     online API: lyrics, translation, shared cache, device sync
shared/            lyrics and translation code used by both versions
server.js          the same API, for running on your own computer
tests/             automatic tests (npm install, then npm test)
wrangler.jsonc     Cloudflare Pages settings
*.bat              one-click helpers for Windows
docs/              pictures, this guide and the font licenses
```

A story-size poster is in [poster.jpg](poster.jpg).
