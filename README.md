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

Music is one of the biggest parts of my day. In my last Spotify Wrapped I had listened for **55,915 minutes, more than
930 hours**, which put me in the **top 3% of listeners**. But many of those songs are in English and French, and I
wanted to understand every line, not only enjoy the sound.

So I joined two things I care about, **music and learning languages**, in one app. I use it with my own Spotify, and I share it
with a few friends. We love using it.

## Three things that make it different

### 🎬 It turns a lyric into a video, in time with the song

Choose one to three lines, add your own photo or clip, and Lyrigo makes a story-size video where **each line appears at
the moment it is sung**.

<p align="center"><img src="docs/video.jpg" alt="Choose the lines, match them to the song, and get a video with the exact second to start the song" width="100%"></p>

- **It knows the right second.** The timing comes from the song itself, and when the video is ready Lyrigo tells you
  where to start the song in Instagram, so the words follow the singing.
- **It is yours to design.** Ready-made looks, colors, text sizes and positions, with the original, the Persian or both.
- **It is private.** The video is made on the phone, so your photo or clip is never uploaded.

<img src="docs/demo.gif" alt="The lyrics follow the song, and each line fills with yellow as it is sung" width="250" align="right">

### 🎧 Music, lyrics and meaning move together

Press play on Spotify and Lyrigo finds the song by itself. The lyrics follow the singing, with a Persian translation
under every line that gives the **meaning**, not word for word.

Tap a favorite song, or one saved line, and Spotify plays it from that exact moment.

### 🧠 It helps you learn, not only read

In **practice mode** the lyrics are blurred: read the Persian, guess the line, then tap to check. You can repeat one
line until you know it, and keep the best ones in **My lines**.

<br clear="right">

## What it looks like

<p align="center"><img src="docs/screens.jpg" alt="Lyrics in sync, practice mode, sharing a line as an image, and the video editor" width="100%"></p>

<details>
<summary><b>See more pictures</b>: welcome tour, card style, favorites and settings</summary>
<br>
<p align="center"><img src="docs/more.jpg" alt="Welcome tour, cover card, favorites and settings" width="100%"></p>
</details>

<sub>Every song in these pictures is invented.</sub>

**Also inside:** sharing lines as an image, offline favorites, device sync with one private code, a sync adjuster for each song, a welcome tour and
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
| **The next songs are prepared in advance** | Lyrics and Persian are ready before the song starts, and a song you have heard opens from the phone. |
| **Its own clock between Spotify’s answers** | Lyrigo asks Spotify about once a second, and the lines still move smoothly. |
| **Only the lyrics go to the AI** | No song title, no artist and nothing about the listener. |
| **Several AI models in a row** | When one is busy or out of free quota, the next one answers. |
| **27 automatic tests** | GitHub runs them on every change, with pretend Spotify and AI services. |

**Private by design:** Spotify sign-in uses PKCE, so there is no secret in the app. Favorites and saved lines stay on the
phone unless you turn on device sync, which stores them under a random code without a name, email or Spotify account.

**Built with:** HTML, CSS, JavaScript, Spotify Web API, LRCLIB, Google Gemini, Cloudflare Pages and KV, Service Worker,
Playwright, GitHub Actions and Claude.

## My part and AI’s part

I decided what Lyrigo should do and set the standard for it: exact sync, a good translation and no waiting. I tested it
on my own iPhone with my own Spotify and music, and the video editor had its own test page on the phone before it
joined the app.

I built it with [Claude](https://claude.com/claude-code), an AI coding assistant, which wrote most of the code from my
direction. The Git history shows its changes.

## What I learned

**An app about music has to feel as fast as music.** The hardest part was speed: finding the song, its lyrics and the
translation, and making Spotify jump to a favorite song or one exact line, without making the listener wait.

That goal shaped the design. Lyrigo prepares the next songs early, keeps finished ones on the phone, and moves its own
clock the moment you tap a line, while Spotify catches up.

## Focused on purpose

Spotify lets a personal app like this one connect up to five people, so Lyrigo is made for me and a few friends. It does
one thing well: it makes songs understandable for Persian speakers. The [demo](https://lyrigo.pages.dev/?demo) lets everyone else try the same app with invented songs.

## License

[MIT](LICENSE) for the code. The fonts, Inter and Vazirmatn, [keep their own licenses](docs/licenses). Lyrics come from
[LRCLIB](https://lrclib.net) and belong to their owners. The tagline is inspired by Victor Hugo.

<p align="center"><sub>Fait avec ❤️ à Montréal</sub></p>
