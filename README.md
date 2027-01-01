# ✂️ Pixvids

**Viral moments, but chunkier.**

Pixvids is the 128bit family's pixel-art AI video editor. Drop in a long
video or stream VOD, and the AI scans the whole thing, flags the moments
most likely to blow up, auto-clips them with pixel captions and effects,
and exports vertical shorts that pop.

🌐 Landing page: https://hootywhooo86.github.io/pixvids/

> Status: the studio works on your own computer. See [Run it](#run-it). It
> isn't hosted yet, and the landing page is still a mock.

## Run it

Needs [Node](https://nodejs.org) 22.18 or newer and [ffmpeg](https://ffmpeg.org).

```sh
npm install
GROQ_API_KEY=your-key npm start      # then open http://localhost:8148
```

Without a key, uploading, cutting, captions on analysed videos and exporting
work; finding moments and making montages don't. Videos, music and the
database stay in `data/`. For an analysis, the sound and some still frames go
to the AI service. All settings are in [.env.example](.env.example).

There is also a Windows installer and an Android app, with everything inside:
see [apps/](apps/README.md).

| Works | Doesn't yet |
|---|---|
| Moment detection with reasons and scores, clip editor, four caption styles, MP4 export | Following the speaker in montages; clips do it |
| The picture follows whoever seems to be talking; one tap cuts silences, "um" and "uh"; laughter, applause, cheering and music are marked | Telling for certain who talks: it goes by faces and moving mouths |
| [Montage Studio](docs/MONTAGE.md): several videos, up to three versions, beat matching, licence checks | A built-in music library |
| Creator Intelligence, shared playbook, learning from choices and results | Reading results from platforms; you type them in |
| Sign-in with 128bit accounts (tested with a stand-in) | Family feed, streaks, quests and XP |

Scores are predictions from what is in the video. They never promise a clip
goes viral. More: [architecture](docs/ARCHITECTURE.md), [API](docs/API.md).

## The idea

Editing is the bottleneck between "that moment was amazing" and "that clip
is posted." Nobody wants to scrub a three-hour VOD by hand. Pixvids does
the hunting:

1. **Drop in footage** — a stream VOD, a long recording, a camera roll dump.
2. **AI moment hunter** — scans audio, visuals and (where available) chat
   for big reactions, clutch plays, funny beats and hype spikes. Every
   candidate moment gets a **viral score**.
3. **Auto-clip + reframe** — one tap trims the moment, reframes it vertical
   (9:16) for Shorts / Reels / TikTok, and keeps the action centred.
   In/out points stay tweakable on a chunky pixel timeline.
4. **Pixel captions + effects** — auto-captions in bold pixel styles
   (chunky, arcade, karaoke word-by-word), plus zooms, transitions and
   effects that make the edit pop.
5. **Export + post** — finished shorts out the door, with posting streaks
   tracked like everything else in the family.

## Features (planned)

- ⌖ AI moment detection with viral scoring
- ✂️ Auto-clip with smart in/out points, manual trim on a pixel timeline
- 📱 Auto-reframe to 9:16 (and 1:1 / 16:9) with subject tracking
- 💬 Auto-captions in pixel styles — chunky, arcade, karaoke
- ✨ Pixel effects, zooms and transitions
- 🔥 Posting streaks and clip quests
- 🏆 XP into **128bitlife** for finished clips and streaks

## Where it fits in the 128bit family

One account, one shared event feed, gamified everything. Pixvids emits
events (`clip.created`, `clip.exported`, `streak.posting`, …) into the
family feed, and **128bitlife** turns them into quests and XP.

Drawing the lines so the family doesn't overlap:

| App | Lane |
|---|---|
| ▶️ [Pixflow](https://github.com/Hootywhooo86/pixflow) | **Watching** — pixel-style YouTube player |
| ✂️ **Pixvids** | **Creating** — AI video editor, viral-moment clipping |
| 🎵 [128bitmusic](https://github.com/Hootywhooo86/128bitmusic) | **Listening** — music stats, streaks, playlist quests |
| 🌐 [pixelbrowser](https://github.com/Hootywhooo86/pixelbrowser) | **Browsing** — the web, but chunkier |

## Open questions

- **What runs moment detection?** On-device model, cloud API, or
  bring-your-own-key (the family has form here)? Cost per hour of footage
  is the number that decides it.
- **Long VOD handling** — chunked upload, resumable processing, and how
  long a scan can take before it feels broken.
- **Caption languages** — English first; what about French (family is
  Canadian) and auto-translate for reach?
- **Platform** — mobile-first (where shorts get posted) vs desktop
  (where VODs live)? Probably mobile editor + desktop ingest.
- **Export formats** — 9:16 / 1:1 / 16:9, resolution caps, watermark on
  free tier?
- **Chat signals** — Twitch/YouTube chat velocity is a gold signal for
  viral moments; how do we get it legally and cheaply?
- **Music/licensing** — trending audio suggestions vs copyright strikes.

## Waitlist

The landing page has an email waitlist form. It still needs a real
**Formspree ID** — the form action is the `YOUR_FORM_ID` placeholder,
same as the other family pages, with a local-confirm fallback so the
mock still feels alive.

---

*Built one pixel at a time.* 🕹️
