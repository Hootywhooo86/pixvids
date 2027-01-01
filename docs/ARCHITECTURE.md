# Pixvids architecture, V2

Three decisions drive this version:

1. **For everyone who makes video**, not only podcasters. Category knowledge is data, not code.
2. **Analysis is multimodal.** Speech, picture, sound, shots and time are merged into one evidence timeline.
3. **Two memories.** Global intelligence is shared; personal intelligence is private. They are separate stores.

A score is a prediction. Nothing in Pixvids calls a clip viral unless its published numbers show it.

## 1. What existed before

| Where | What | State | Use in V2 |
|---|---|---|---|
| `index.html` | Landing page with an editor demo | **Mock.** The four moments, their scores, the scan (a 0.9 s timer) and the export (a random progress bar) are hard-coded. Nothing is uploaded, analysed or exported. | Kept as is. Its palette, type and caption styles carry over. |
| `index.html` waitlist | Email form | **Broken.** Its Formspree ID is a placeholder, so it says "you're on the list" and saves nothing. | Needs a real ID from the owner. |
| `README.md` | Brief | Planned features and event names | Event names kept |
| 128bittracker | Node 22 server, small router, ES-module frontend | Working | Same shape of server and frontend; `pixel-icons.js` drawing approach |
| 128bitfit `lib/family/client.ts` | 128bit account over plain fetch | Working | Same calls for sign-in |
| Family feed (`log_events`) | Shared Supabase event feed | Working | Phase 4 |
| Pixflow `quest/` | XP and level rules | Working, in a GPL Android app | The rule is reused, not the code |
| 128bitlife | The RPG hub | **Not built.** Only the feed exists | Phase 4 posts to the feed |

## 2. Diagram

```mermaid
flowchart TB
  subgraph UI[Studio, browser]
    U[Library and upload] --- E[Moments and editor] --- C[Creator Intelligence] --- A[Playbook admin]
  end
  UI -->|HTTP API, structured JSON| API[API: auth, validation, isolation]
  API --> Q[(Jobs)]
  Q --> W[Worker]
  subgraph PIPE[Analysis pipeline]
    M[Media: probe, waveform, shots, frames] --> EV[Evidence timeline: L speech, F frames, A sound, S shots]
    T[Speech to text, word times] --> EV
    V[Vision: visible facts only] --> EV
    EV --> DNA[Content DNA]
    DNA --> R[Retrieval]
    R --> D[Discover candidates]
    D --> J[Judge each in context]
    J --> VF[Verify evidence, in code]
    VF --> S[Score, gates, confidence, in code]
  end
  W --> PIPE
  subgraph GLOBAL[Global intelligence, no creator ids]
    PB[(Viral Playbook)]; FW[(Versioned framework, taxonomy, platforms)]; GP[(Aggregated patterns)]
  end
  subgraph PERSONAL[Personal intelligence, row-level security]
    PR[(Preferences)]; FB[(Decisions and edits)]; PF[(Published performance)]
  end
  GLOBAL --> R
  PERSONAL --> R
  S --> MO[(Predictions, immutable)]
  MO --> EVAL[Evaluation] 
  FB --> EVAL
  PF --> EVAL
  EVAL --> PROP[Change proposals] -->|a person approves| FW
  PF -->|consent and minimum group size| GP
```

## 3. The pipeline

| Step | Does | Done by |
|---|---|---|
| Media | Probe, loudness every 100 ms, shot changes, frames | ffmpeg |
| Speech | Words with times, and which of them are "um" and "uh" | Whisper on Groq |
| Reactions | Laughter, applause, cheering, music | YAMNet, on the device |
| Vision | Visible facts per numbered frame. Expressions are described ("mouth open, hand on head"), never diagnosed ("devastated") | Vision model |
| Content DNA | Weighted categories, format, tone, structure, themes | Text model, checked in code |
| Retrieval | Playbook by meaning, category and platform; the creator's own preferences | Local embeddings, SQL |
| Discover | Proposes candidates by pointing at evidence ids | Text model |
| Judge | Sees the candidate with what comes before and after. Scores 11 categories with evidence ids | Text model |
| Verify | Drops evidence that doesn't exist, checks quotes, resolves ids to real times | Code |
| Score | Category-aware weights, gates, confidence, platform fit | Code |

**Why timestamps can't be invented:** models never write one. They answer with ids such as `L12`; code looks up the time.
The transcript in a result is also copied from the evidence, not from a model's answer.

**What the engine can't perceive.** Of sounds, only level, pace, laughter, applause, cheering and music are known. In a test on
labelled recordings, clear laughter was found 18 times out of 22 and applause 18 out of 19; laughter as loud as the talking over
it only 10 times out of 22. Laughter can also be a laugh track: it shows a reaction in the recording, not what viewers will do. Frames are sampled, so a very short visual event between samples can be missed. Both lower confidence and are
stated in the result.

### Four predictions and one fact

| Label | Set by |
|---|---|
| Interesting | Value to someone already watching |
| Emotionally compelling | Emotional impact score |
| Highly engaging | Hook, curiosity and retention together |
| Viral potential | Overall score past the bar, no gate hit, confidence not low |
| **Demonstrated performance** | Only `performance_snapshots`. The engine can't write it. |

## Following and cleaning up

Both are worked out from the video on the device, without an AI service, and both use one set of rules in `public/shared/edit.js`, so
the preview and the export agree.

- **Follow the speaker.** `media/faces.ts` finds faces five times a second. `analysis/follow.ts` links them into people by place,
  and picks one at a time by how much their mouth moves while there is sound, with a price on switching. `cameraPath` turns that into
  a camera: still while the speaker stays near the middle, a soft move when they leave it, a cut to someone else. Clips only.
- **Clean up speech.** `cutsIn` finds silences by level, and fillers that the transcript marked. What is heard as laughter or
  applause is left in, and each cut can be put back (`edit.spare`).
- `services/senses.ts` keeps the answers beside the video (`faces.json`, `heard.json`). Faces are kept as places and sizes only.

## 4. Global and personal memory

| | Global | Personal |
|---|---|---|
| Holds | Playbook, framework, taxonomy, platform profiles, aggregated patterns | Choices, edits, preferences, performance |
| Creator id | None, in any table | On every row |
| Access | Read-only to creators | Row-level security: own rows only |
| Changes | A person reviews and approves a new version | Each decision; the creator can correct, dismiss, reset, delete |
| Effect on a score | Weights and guidance | At most ±8 points, always shown apart from the base score |

**Personal learning**
- *Explicit* preferences are what the creator set. *Inferred* ones are what their decisions suggest. Explicit wins.
- An inferred preference needs at least 5 decisions across 3 videos, and a clear difference from that creator's usual rate. One choice never makes one.
- A dismissed inference stays dismissed.

**Global learning**
- Off unless the creator turns it on. Two separate consents: shared patterns, and training data.
- Each creator counts once per cell, however much they publish. A cell needs 20 creators or it isn't written.
- Only numbers and pattern labels cross over: no transcript, title, frame or id.
- Withdrawing consent removes the creator from the next build, and every new build retires the last.

## 5. Learning and calibration

Three things are recorded apart: **A** the prediction (immutable), **B** the creator's choice, **C** the published result.

- **Outcome.** Snapshots are compared at a similar age (about 7 days), against the *same creator's* other posts on the *same platform*. That handles creator and audience size; similar duration is preferred when there is enough. Retention 40%, shares 25%, saves 15%, follows 12%, comments 8%, over whatever was measured. **Views are not part of it.**
- **Metrics.** Rank correlation and pairwise accuracy within a creator, calibration by score band, each category's own correlation, all by platform, category, length and framework version. Under 20 samples it answers "not enough data".
- **Changing the rules.** Evaluation can *propose* new weights, given at least 200 published clips from 20 creators, tested on creators it did not learn from, moving no weight more than 15%. A person approves. Nothing activates itself.
- **Replay.** Evidence bundles are frozen, so a new version can be scored on what the old one saw.
- **Known bias.** Only published clips get results, and creators publish what the engine likes. Evaluation reports this.
- **Fine-tuning.** The dataset export takes consented rows only, re-keyed each time, without text.

## 6. Schema

[`db/migrations/001_init.sql`](../db/migrations/001_init.sql) is the source of truth. It runs as is on PGlite locally and Postgres when hosted.

```mermaid
erDiagram
  creators ||--o{ videos : owns
  creators ||--o{ consents : gives
  creators ||--o{ preferences : has
  videos ||--o{ evidence_bundles : "seen as"
  videos ||--o{ content_dna : "classified as"
  videos ||--o{ analysis_runs : "analysed by"
  evidence_bundles ||--o{ analysis_runs : feeds
  analysis_runs ||--o{ moments : predicts
  analysis_runs ||--o{ run_knowledge : "was influenced by"
  moments ||--o{ clips : "chosen as"
  moments ||--o{ feedback_events : receives
  clips ||--o{ publications : "published as"
  publications ||--o{ performance_snapshots : measures
  pattern_builds ||--o{ global_patterns : contains
```

Standing alone because they are global: `knowledge_entries`, `component_versions`, `evaluation_runs`, `change_proposals`.

## 7. Service boundaries

| Module | Owns | Must not |
|---|---|---|
| `src/media` | ffmpeg | Know about AI |
| `src/ai` | Model calls, retries, rate limits | Know about scoring |
| `src/analysis` | Evidence | Judge anything |
| `src/dna` | Classification | Score |
| `src/engine` | Candidates, verification, scoring | Touch the database |
| `src/memory` | Playbook, preferences, consent, retrieval | Change framework weights |
| `src/learning` | Outcomes, evaluation, proposals, exports | Activate anything |
| `src/http` | Auth, validation, routes | Hold business rules |
| `knowledge/*.json` | Framework, taxonomy, platforms, first playbook entries | |

A new category, platform or weight is a new version of a JSON document. No code changes. The API is in [API.md](API.md).

## 8. Stack

Node 22 running TypeScript directly, no build step, and plain ES modules in the browser, as in 128bittracker.
Postgres rather than Tracker's SQLite, because isolation between creators is enforced by the database itself.
PGlite is real Postgres in-process, so a laptop needs no database server.

**Storage.** Files live under `data/videos/<id>/`, named by id, never by upload name. Hosted: object storage with signed URLs, behind the same module.

**Scale.** The API and the worker share one process now. The job row is the contract between them, so workers can move out without changing the API. The limit today is the AI plan: the connected Groq plan allows 100 requests a day per model and 8,000 tokens a minute. A 10-minute video takes about 10 text requests, so roughly 10 such videos a day.

## 9. Security and privacy

- **Isolation** is in Postgres (row-level security under a restricted role), so a missing `where` can't leak another creator's rows.
- **Sign-in.** Local mode serves one creator on this computer only. Hosted mode verifies the 128bit account and keeps an HttpOnly, SameSite cookie. The server refuses to listen publicly in local mode.
- **Uploads** are size-limited, checked by ffprobe and limited to ordinary containers, so a playlist file can't make ffmpeg read other files or URLs.
- **Prompt injection.** Speech and on-screen text are untrusted. Models return ids and bounded fields only, have no tools, and the browser never renders their text as HTML.
- **What leaves the server.** Audio goes to the speech provider, sampled frames to the vision provider, transcripts to the text provider. The upload screen says so. Embeddings run locally.
- **Faces.** Visible expressions are described. No one is identified and no face data is stored.
- **Rights.** Export everything, delete a video, delete the account; deletion removes rows and files. Consent changes are kept as a record until then.

## 10. Real, mocked, future

| | |
|---|---|
| **Functional (this build)** | Upload, evidence, Content DNA, engine, playbook with semantic search and admin, personal memory, feedback, Creator Intelligence, evaluation, trimming, captions, reframing, export, [Montage Studio](MONTAGE.md) with your own music |
| **Functional, but starts empty** | Performance data is typed in. Accuracy and shared patterns stay blank until there is enough. |
| **Mocked** | Only the landing page demo |
| **Future** | Music catalogue, platform analytics connections, sound-event recognition, subject tracking, direct posting, XP and quests |

### What platforms will share

| | YouTube Analytics API | Instagram insights | TikTok video object |
|---|---|---|---|
| Views, comments, shares | Yes | Views; confirm the rest | Yes |
| Watch time or share watched | Yes (`averageViewPercentage`) | Confirm (`reels_skip_rate` exists) | **Not listed** |
| Saves | Playlist adds, as a stand-in | Confirm | Not listed |
| Follows per video | Yes (`subscribersGained`) | Confirm | Not listed |

YouTube's average percentage leaves out looping, so it can't measure rewatches. Each connection needs a developer app and the platform's approval.
Sources: [YouTube](https://developers.google.com/youtube/analytics/metrics), [Instagram](https://developers.facebook.com/docs/instagram-platform/changelog), [TikTok](https://developers.tiktok.com/doc/tiktok-api-v2-video-object).

## 11. Migration plan and roadmap

Nothing is migrated away: there was no app or data. The landing page stays at the root; the app is added beside it.

| Phase | Contents | Needs |
|---|---|---|
| 1 | Schema, media, evidence, Content DNA, engine, API | Groq key |
| 2 | Playbook, admin, retrieval, personal memory, evaluation | |
| 3 | Studio: moments, feedback, trim, captions, reframe, export, Creator Intelligence | |
| Montage | Montage Studio: several videos, music, versions, editor | |
| 4 | Hosting, 128bit sign-in live, family feed, XP and quests | A host, a Postgres database, the redirect address added in Supabase |
| 5 | YouTube connection first, then Instagram and TikTok | Developer apps and approval |
| 6 | First calibration against real results; sound events; subject tracking | About 200 published clips |
