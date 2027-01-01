# API

JSON in and out. Errors are `{ "error": "a sentence for people" }` with 400 (wrong input), 401 (sign in), 403, 404 (missing, or someone else's), 409 (not possible right now). Everything belongs to the signed-in creator. In `local` mode there is one creator and the server only answers on this computer.

## Session

| | |
|---|---|
| `GET /api/setup` | Settings the studio needs: categories, platforms, scoring, AI status |
| `POST /api/session` | Sign in with `{ accessToken }` from the 128bit account service. `DELETE` signs out |
| `GET /api/health` | Is it running |
| `PUT /api/settings/ai` | The AI key: `{ key }`, empty to remove it. Only on someone's own device |
| `GET /api/updates`, `PUT /api/updates` | Is there a newer version (`?now=1` looks at once); `{ on }` switches the daily look. Only on someone's own device |

## Videos and music files

Create the record, then send the bytes in order. A 409 or a repeated part is safe: the answer says how much has arrived.

| | |
|---|---|
| `POST /api/videos` | `{ name, bytes }` |
| `PUT /api/videos/:id/source?offset=N` | Raw bytes from `N`. Answers `{ received }` |
| `GET /api/videos`, `GET /api/videos/:id` | List; one with its analysis, moments and clips |
| `PATCH`, `DELETE /api/videos/:id` | Rename; delete with everything made from it |
| `PUT /api/videos/:id/dna` | Correct the Content DNA: `{ categories: [{ id, share }] }` |
| `GET /api/videos/:id/sounds` | Laughter, applause, cheering and music: `{ state: "done" \| "working" \| "failed", found, progress }`. Ask again while it works; `?retry=1` after a failure |
| `GET /api/videos/:id/follow?start=&end=` | Who to follow between two times, answered the same way |
| `GET /api/media/(videos\|exports\|tracks)/:id/(play\|strip\|signals\|download)` | Files |

## Moments and clips

| | |
|---|---|
| `POST /api/videos/:id/analyses` | `{ platform }`. Follow with `GET /api/analyses/:id`; `DELETE` stops it |
| `GET /api/moments/:id/explanation` | Why it was picked, risks, changes, what informed it |
| `POST /api/moments/:id/feedback` | `{ decision: "select" \| "reject" \| "clear", reason? }` |
| `POST /api/videos/:id/clips` | `{ momentId }` or `{ start, end }` |
| `PATCH`, `DELETE /api/clips/:id` | `{ start, end, title, edit }` |
| `POST /api/clips/:id/exports` | `{ side: 720 \| 1080, fps: 24 \| 30 \| 60 }`. Follow with `GET /api/exports/:id`; `DELETE` stops it |

## Montages

| | |
|---|---|
| `GET`, `POST /api/tracks`, `PUT /api/tracks/:id/source?offset=N` | Your music, sent like a video |
| `PATCH`, `DELETE /api/tracks/:id` | Details and rights: `{ title, artist, genre, moods, licence, licenceDetails, restrictions, platforms, commercial, expiresOn, confirmed }` |
| `GET`, `POST /api/montages` | `{ title, videos: [id], brief: { duration, aspect, platform, style, mood, transition, captions, commercial, wish } }` |
| `GET`, `PATCH`, `DELETE /api/montages/:id` | One with footage, transcripts and versions; change; delete |
| `POST /api/montages/:id/generate` | Makes new versions, replacing the old. `DELETE` stops it |
| `PUT /api/versions/:id` | `{ timeline }`, as in [MONTAGE.md](MONTAGE.md#timeline) |
| `POST /api/versions/:id/exports` | As for clips. 409 when the music isn't cleared |

## Results and Creator Intelligence

| | |
|---|---|
| `POST /api/publications`, `POST /api/publications/:id/snapshots` | A published clip, and its numbers on a date. `DELETE /api/publications/:id` |
| `GET /api/me/intelligence` | Everything learned about you |
| `PUT /api/me/preferences` | `{ dimension, value, direction: "prefer" \| "avoid" }`. `PATCH`, `DELETE /api/me/preferences/:id` |
| `PUT /api/me/consents` | `{ scope, granted }`. Both are off at first |
| `POST /api/me/reset`, `GET /api/me/export`, `DELETE /api/me` | Forget what was learned; download all; delete all |

## Playbook

| | |
|---|---|
| `GET /api/playbook`, `GET /api/playbook/search?q=&category=&platform=&collection=` | Read and search |
| `GET /api/playbook/:id`, `POST /api/playbook`, `POST /api/playbook/:id/review`, `DELETE /api/playbook/:id` | Admins: versions, add a draft, approve or retire, delete |
