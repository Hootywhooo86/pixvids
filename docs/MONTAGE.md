# AI Montage Studio

Extends Pixvids; replaces nothing. It reuses uploads, evidence, Content DNA, playbook retrieval, personal memory, the renderer and exports.

```mermaid
flowchart LR
  V[Several videos] --> E[Evidence, as for clips]
  V --> P[Picture and sound measures]
  E --> F[Footage library: segments with ids]
  P --> F
  M[Your music and its licence] --> B[Beats, bars, energy]
  F --> S[Sequencing AI: up to 3 plans]
  B --> S
  C[Your preferences] --> S
  S --> R[Rules: real ids, no repeats, whole sentences, length, beats, licence]
  R --> T[Timeline] --> U[Editor with undo] --> X[Same renderer, MP4]
  U --> L[What you changed] --> C
```

## Database (`db/migrations/002_montage.sql`)

| Table | Holds |
|---|---|
| `tracks` | Your music: title, artist, licence, permitted platforms, commercial permission, expiry, and the measured analysis |
| `montages`, `montage_videos` | The project, its brief and its footage in order |
| `footage` | Segments per video and analysis version, always with source times |
| `montage_versions` | Up to three proposals. `proposed` never changes; `timeline` is your working copy |
| `exports` | Now for a clip or a montage version |

All are under the same row-level isolation as everything else.

## Upload and processing

Videos arrive in parts, exactly as in the library, and can be reused from it. Making a montage runs per video, skipping what is already stored: evidence, then picture and sound measures, then segments. Music is uploaded the same way and measured on this machine; it is never sent anywhere.

**Segments.** Every spoken sentence is one, and every shot is one or more, each split around its steadiest, sharpest part. Each carries: source video and times, words, what frames show, people, sharpness, light, movement in the scene, camera movement (steady, pan, tilt, shaky), sound level, and which other segments look the same.

## AI workflow

1. **Label.** One request per video names what each segment is good for (action, reaction, dialogue, establishing, detail, opening, closing) and how interesting it is.
2. **Sequence.** One request sees every candidate from all videos, the brief and your preferences, and returns up to three plans as lists of segment ids with a reason for each place, a music brief and how the plans differ.
3. **Rules, in code.** Unknown ids are dropped, near-identical shots are used once, chronological plans are sorted, sentences stay whole, the length fits the brief, and cuts between pictures move to a beat when the footage allows. Speech is never cut to fit a beat.

The model never writes a time. The studio shows what the rules changed and how well each plan fits.

## Music

There is no built-in catalogue, because Pixvids holds no licences. Each plan asks for a mood, energy, tempo range and kind of music; your own tracks are matched against it.

- **You state:** title, artist, moods, genre, licence, platforms, commercial use, expiry, and that you hold the rights.
- **Measured:** duration, tempo, beats, bars, energy per bar, quiet openings, builds, drops, high-energy sections, ending.
- **Not claimed:** which section is a chorus and which part is instrumental. That needs recognition Pixvids doesn't do; high-energy sections stand in. Bars assume four beats.

A track can be proposed or exported only if you confirmed the rights, it hasn't expired, and it covers the project's platform and commercial use. This is checked again at export. Pixvids records what you state; it can't verify a licence.

## Timeline

```ts
{ aspect: '9:16',
  items: [{ id, video, segment, in, out, focus, fit, volume, transition: { type, duration } | null, role, why }],
  music: { track, from, gainDb, duck, fadeOut } | null,
  captions: { style, y, emphasis, fixes },
  texts: [{ text, start, end, y }] }
```

`in` and `out` are source seconds; the place in the montage follows from the order. `public/shared/montage.js` works it out for both the preview and the export. Undo and redo keep whole timelines in the browser; each change is saved.

## Rendering

One ffmpeg graph: each item is cut from the original upload, framed, joined or blended, then captions, then music, lowered under speech. MP4 in 9:16, 16:9, 1:1 or 4:5, at 720p or 1080p and 24, 30 or 60 fps.

## API

`/api/tracks` (list, add, upload, edit, delete) · `/api/montages` (list, create, read, change, delete) · `POST /api/montages/:id/generate` · `PUT /api/versions/:id` (timeline) · `POST /api/versions/:id/reset` · `POST /api/versions/:id/exports`. Details in [API.md](API.md).

## Learning

An export records what you changed from the proposal: removed, added, moved and trimmed clips, music and transitions. The same rules as for clips decide when that becomes a preference (style, music mood, transitions), and all of it shows on Creator Intelligence.

## Tests

Beat detection on tracks with a known tempo; camera movement and repeats on made footage; the planner's rules with fixed AI answers; licence checks; isolation; a rendered montage checked for length, size and sound.

## What works and what doesn't yet

| | |
|---|---|
| **Works** | Everything above |
| **Simpler in the preview** | Transitions show as a crossfade, and music is lowered in steps. The export is exact. |
| **Not built** | A music catalogue, chorus or vocal detection, following a subject inside the frame, sound-event recognition, collaborative editing |
