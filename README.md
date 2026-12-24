<p align="center">
  <a href="https://lyrigo.pages.dev/?demo"><img src="docs/banner.jpg" alt="Lyrigo: music says what words can’t. Synced lyrics with Persian under every line." width="100%"></a>
</p>

<h3 align="center">Turns the songs you play on Spotify into language lessons: synced lyrics, with natural Persian under every line.</h3>

<p align="center">
  <a href="https://lyrigo.pages.dev/?demo"><b>▶ Try the demo: lyrigo.pages.dev/?demo</b></a><br>
  Invented songs, no sign-in and no Spotify needed · iPhone, Android and computer
</p>

<p align="center">
  <a href="https://github.com/Djsoroush/lyrigo/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/Djsoroush/lyrigo/actions/workflows/tests.yml/badge.svg?branch=main"></a>
  <img alt="Installs on the Home Screen" src="https://img.shields.io/badge/installs-on%20the%20Home%20Screen-F2B33D">
  <img alt="No framework" src="https://img.shields.io/badge/stack-HTML%20·%20CSS%20·%20JS-15171C">
</p>

## Why I built it

I wanted to **learn English and French from the songs I already love**, on the bus, in the metro, anywhere. Most lyrics
apps only show the words. Lyrigo shows **what they mean**, line by line, while the music plays.

*(Soroush, your own story goes here.)*

## Three things that make it different

<img src="docs/demo.gif" alt="The lyrics follow the song, and each line fills with yellow as it is sung" width="250" align="right">

### 🎧 It follows your music by itself

Press play on Spotify and Lyrigo finds the song, moves with it line by line, and prepares the next songs in your queue
so they open quickly. Tap a line to hear it again, or repeat it until you know it.

### 🧠 It helps you learn, not only read

The Persian is translated for its meaning, not word for word. In **practice mode** the lyrics are blurred: read the
Persian, guess the line, then tap to check. Lines you like go to **My lines**, one tap away from the moment they are sung.

### 🎬 It turns a line into a story

Share a line as an image, or put it on your own clip or photo with the **built-in video editor**. The video is made on
the phone itself, so **your clip is never uploaded**.

<br clear="right">

## What it looks like

<p align="center"><img src="docs/screens.jpg" alt="Lyrics in sync, practice mode, sharing a line as an image, and the video editor" width="100%"></p>

<details>
<summary><b>See more pictures</b>: welcome tour, card style, favorites and settings</summary>
<br>
<p align="center"><img src="docs/more.jpg" alt="Welcome tour, cover card, favorites and settings" width="100%"></p>
</details>

<sub>Every song in these pictures is invented.</sub>

**Also inside:** offline favorites, device sync with one private code, a sync adjuster for each song, a welcome tour and
adjustable text size. [See the guide](docs/GUIDE.md).

## How it works

```mermaid
flowchart LR
    S["🎵 Spotify<br/>what is playing"] --> A["📱 Lyrigo<br/>on the phone"]
    A -- song name --> F["☁️ Small online API<br/>Cloudflare"]
    F --> L["📖 LRCLIB<br/>timed lyrics"]
    F -- "new lyrics only" --> G["🧠 Gemini<br/>Persian translation"]
    F <--> K[("Shared cache")]
    F -- "lyrics + Persian" --> A
```

| Choice | Why |
|---|---|
| **A saved translation is named after the lyrics themselves** | A song can never get another text’s translation, and the same lyrics are translated only once. |
| **Every translation is checked for missing lines** | The AI is asked again for lines it skipped, and only complete results are shared. |
| **Its own clock between Spotify’s answers** | Lyrigo asks Spotify about once a second, and the lines still move smoothly. |
| **Only the lyrics go to the AI** | No song title, no artist and nothing about the listener. |
| **Several AI models in a row** | When one is busy or out of free quota, the next one answers. |
| **24 automatic tests** | GitHub runs them on every change, with pretend Spotify and AI services. |

**Private by design:** Spotify sign-in uses PKCE, so there is no secret in the app. Favorites and saved lines stay on the
phone unless you turn on device sync, which stores them under a random code without a name, email or Spotify account.

**Built with:** HTML, CSS, JavaScript, Spotify Web API, LRCLIB, Google Gemini, Cloudflare Pages and KV, Service Worker,
Playwright, GitHub Actions and Claude.

## My part and AI’s part

*(Soroush, your answers go here: what you decided, tested and changed.)*

I built it with [Claude](https://claude.com/claude-code), an AI coding assistant, which wrote most of the code from my
direction.

## What I learned

*(Soroush, your answer goes here.)*

## Focused on purpose

Lyrigo is a personal app that I share with a few friends, and it does one thing well: it makes songs understandable for
Persian speakers. The [demo](https://lyrigo.pages.dev/?demo) lets everyone else try the same app with invented songs.

## License

[MIT](LICENSE) for the code. The fonts, Inter and Vazirmatn, [keep their own licenses](docs/licenses). Lyrics come from
[LRCLIB](https://lrclib.net) and belong to their owners. The tagline is inspired by Victor Hugo.

<p align="center"><sub>Fait avec ❤️ à Montréal</sub></p>
