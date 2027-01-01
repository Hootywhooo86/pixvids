# Software inside the Pixvids apps

- **FFmpeg**, with **x264** and other libraries: GNU GPL version 2 or later (Windows build: version 3 or later). It runs as a separate program. Source: https://ffmpeg.org and https://www.videolan.org/developers/x264.html. Windows build: https://github.com/BtbN/FFmpeg-Builds. Android build: FFmpeg 8.0 and x264 stable, unchanged, made by `apps/android/build-ffmpeg.sh` in the Pixvids repository, which lists the exact sources and settings.
- **libass** (ISC), **FreeType** (FreeType License), **HarfBuzz** (MIT), **FriBidi** (LGPL 2.1 or later), **dav1d** (BSD 2-Clause).
- **Electron** and **Chromium** (Windows): MIT and others; see `LICENSES.chromium.html` beside the app.
- **Node.js** (MIT), **ICU** (Unicode License), **OpenSSL** (Apache 2.0), **SQLite** (public domain), **c-ares** (MIT), **zlib** (Zlib). The Android builds come from https://github.com/termux/termux-packages.
- **PGlite** and **PostgreSQL**: Apache 2.0 and the PostgreSQL License. **pgvector**: PostgreSQL License.
- **YuNet** by Shiqi Yu (MIT) finds faces and **YAMNet** by Google (Apache 2.0) recognises sounds. See `models/README.md`. **ONNX Runtime** (MIT, Copyright Microsoft Corporation) runs them.
- **Transformers.js** (Apache 2.0), **sharp** (Apache 2.0) and **libvips** (LGPL 3 or later): Windows only.
- Fonts **Press Start 2P**, **Jersey 15** and **Inter**: SIL Open Font License 1.1. The licence texts are in `public/fonts`.
