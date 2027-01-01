# The apps

Both apps hold the whole of Pixvids: the server, the screens, the database and ffmpeg. Nothing needs installing beside them, and videos stay on the device. No AI key is included: each person adds their own in Settings.

| | Windows | Android |
|---|---|---|
| File | `Pixvids-Setup-<version>.exe` | `Pixvids-<version>.apk` |
| Needs | 64-bit Windows 10 or 11 | Android 10 or newer, 64-bit ARM |
| Shell | Electron, [windows/main.mjs](windows/main.mjs) | A web view and a foreground service, [Engine.java](android/app/src/main/java/family/bit128/pixvids/Engine.java) |
| Data | `%APPDATA%\Pixvids` | The app's own storage. Uninstalling deletes it |
| Finished clips | Where you choose | `Movies/Pixvids` |
| Search by meaning | Yes, after one 35 MB download | No, search goes by words |

The server listens on `127.0.0.1` only, and each start makes a new secret that every request must carry (`PIXVIDS_LOCAL_TOKEN`), so other programs on the device can't read anything.

## Build

On Linux, with Node 24, after `npm install` here:

```sh
# Windows: NSIS, and an unpacked win64-gpl-shared build from github.com/BtbN/FFmpeg-Builds
node windows/build.mjs <ffmpeg folder>

# Android: the Android SDK and NDK, patchelf, meson, nasm, gradle
ANDROID_NDK=… SRC=<sources> android/build-ffmpeg.sh arm64-v8a <ffmpeg folder>/arm64-v8a
python3 android/fetch-node.py aarch64 <termux folder>/aarch64
ANDROID_HOME=… PIXVIDS_KEYSTORE=… PIXVIDS_KEYSTORE_PASSWORD=… node android/build.mjs <ffmpeg folder> <termux folder>
```

Files land in `dist/`, which isn't committed.

**The Android signing key** isn't in the repository. An update only installs over a build signed with the same key, so keep it safe.

**The Windows installer isn't signed**, so Windows warns the first time. A code signing certificate would stop that.

## What was tested

Without a Windows PC or an Android phone at hand:

- **Windows, 0.2.0:** in Wine, the installer over 0.1.0 (the old video was still there), then upload, following the speaker, marking applause, cutting silences, export, and the Updates section. In 0.1.0 also playing, opening again and search by meaning.
- **Android, 0.2.0:** the engine from the APK on emulated ARM with Android 14's own system libraries: upload, marking applause, following the speaker, export. Its picture path matched the desktop's. Cutting silences was not tried there. Emulation is slow, so this says nothing about the speed of a phone.
- **Android, 0.1.0:** in an Android 14 emulator the APK installs, opens and starts its engine, and reopens the page when Android ends it. The web view of that emulator crashes on every page, even in Android's own test app, so the studio's screens, the file picker and saving to `Movies/Pixvids` still need a try on a phone.
- **Update notices:** the question to GitHub works, but the notice itself was only seen with made-up answers, as there is no release yet.
