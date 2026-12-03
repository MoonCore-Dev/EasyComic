<div align="center">

<img src="build/icon.png" alt="EasyComic" width="120" height="120">

# EasyComic

### Comics made simple — a lightweight, clean, immersive and versatile local comic reader

[![Version](https://img.shields.io/badge/Version-2.0.0-blue.svg)]()
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows-success.svg)]()
[![Format](https://img.shields.io/badge/Formats-CBZ%20%7C%20CBR%20%7C%20PDF%20%7C%20EPUB%20%7C%20...-orange.svg)]()

[简体中文](README.md) | [English](README.en.md)

</div>

---

> 🍃 **No network, no account, no ads, no tracking.**
> Drop in your comic files and let EasyComic handle the rest.

EasyComic is a fully local Windows comic reader. Your comic files, reading progress, covers and settings stay on your own computer. No account is required, and nothing is uploaded to a server.

---

## 🚀 What's new in 2.0.0

- Added Traditional Chinese, English, Japanese, Korean, Spanish, French, German, Italian, Brazilian Portuguese and Russian interfaces.
- Added system-language following and manual interface-language selection.
- Webtoon mode now uses a fixed width and natural image height, ideal for long Korean and Chinese webtoons.
- Added pinch-to-zoom, touchpad zoom and `Ctrl + mouse wheel` zoom.
- Added single-page, double-page and continuous webtoon modes, plus auto-play.
- Added natural numeric library sorting, six sort modes and manual drag-and-drop ordering.
- Fixed TIFF color casts, JPEG-in-TIFF decoding and FB2 cover/content reading.
- Improved startup speed, cover loading, long-image memory usage and reader stability.
- Added crash logs, load-failure retry and a startup loading screen.
- Added both installer and portable Windows release packages.

---

## ✨ Why EasyComic

### 📚 Reads almost any format

| Type | Supported formats |
|------|-------------------|
| Comic archives | **CBZ / CBR / CB7 / CBT** (ZIP / RAR / 7Z / TAR) |
| Documents | **PDF / EPUB / FB2** |
| Image folders | JPG / JPEG / PNG / WEBP / AVIF / GIF / BMP / TIFF |
| Single images | JPG / PNG / WEBP / AVIF / GIF / BMP / TIFF |

- Nested archives are parsed recursively.
- Image-folder comics are detected automatically and sorted in natural order.
- File types show the actual image format; mixed formats appear as `MIXED`.

### 📖 Three reading modes for manga, comics and webtoons

- **Single page**: ideal for most manga, American comics and standard comic books.
- **Double page**: supports spreads and can use normal left-to-right or Japanese right-to-left reading order.
- **Continuous webtoon**: fixed page width with natural image height, ideal for long Korean and Chinese webtoons.

### 🔍 Optimized for long-image reading

- Pinch-to-zoom and continuous touchpad zoom.
- `Ctrl + mouse wheel` zoom while preserving the original wheel-step behavior.
- Arrow-key vertical scrolling in webtoon mode.
- Three scroll-step presets: `120 / 200 / 320`.
- Windowed loading for long pages, with page data released when far outside the viewport.

### 🔄 Page turning and reading experience

- Normal left-to-right and Japanese right-to-left modes.
- Page-flip, slide and no-animation transitions.
- Progress jumping in single-page, double-page and webtoon modes.
- The window can still be moved through the top drag area in immersive mode.
- Reading position is saved automatically and restored next time.

### 🖼️ Library management

- Automatic first-page covers and custom cover support.
- Reading progress bars, finished markers and recent reading.
- Title ascending/descending, recent reading, added-time and manual sorting.
- Drag-and-drop ordering with an insertion indicator between two covers.
- Hide comics, remove them from the library and keep the original files.
- Folder imports show a spinner without displaying an incorrect comic count early.

### 🌐 Complete multilingual interface

The app supports 11 interface locales:

- Simplified Chinese
- Traditional Chinese
- English
- 日本語
- 한국어
- Español
- Français
- Deutsch
- Italiano
- Português (Brasil)
- Русский

The title bar, library, search, recent reading, import screen, reader, settings, confirmation dialogs, notifications, startup screen and system dialogs all support language switching.

### ⚡ Performance and reliability

- First-screen data is read locally to reduce an empty library wait.
- Covers use an in-memory LRU cache and concurrent-request deduplication.
- The reader loads only the current page and nearby pages instead of an entire comic at once.
- Long-page data is released after leaving the viewport.
- The startup screen can move the window, and startup failures provide an error page and crash logs.
- PDF/TIFF rendering windows are created on demand with timeout and retry handling.

### 🔒 Fully local, genuinely private

- No account registration.
- Comic files, reading progress and settings are never uploaded.
- Update checking is the only optional network feature.
- Installed-version user data is stored by default in:

`%APPDATA%\EasyComic\user-data\`

- Portable-version user data is stored in the `EasyComicData\` folder next to the executable.
- Uninstalling the installed version does not automatically delete user data.

---

## 🚀 Download and installation

### Option 1: Download the installer (recommended for most users)

1. Open the [Releases page](https://github.com/MoonCore-Dev/EasyComic/releases).
2. Download `EasyComic-Setup-2.0.0-x64.exe`.
3. Double-click to install.

### Option 2: Download the portable version

1. Download `EasyComic-Portable-2.0.0-x64.exe`.
2. Place it in a writable folder and run it directly. No installation is required.
3. The portable build creates an `EasyComicData\` folder next to the executable. Library data, covers, reading progress and settings are stored there. Move the executable together with this folder when migrating.

> Do not place the portable build in a read-only folder or a system directory that requires administrator access; otherwise the app falls back to the default user-data directory.

> ⚠️ The project does not have a paid code-signing certificate, so Windows may show a SmartScreen warning on first launch. Choose **More info → Run anyway**. The project is open source and the code can be reviewed.

### Option 3: Run from source (developers)

```bash
git clone https://github.com/MoonCore-Dev/EasyComic.git
cd EasyComic
npm install
npm run electron:dev
```

Build a production release:

```bash
npm run build
npm run electron:build
# Installer and portable builds are written to release/
```

---

## ⌨️ Keyboard shortcuts

| Key | Action |
|-----|--------|
| `←` / `→` | Previous / next page; vertical scrolling in webtoon mode |
| `↑` / `↓` | Page navigation in paged modes; scroll-step movement in webtoon mode |
| `PageUp` / `PageDown` | Previous / next page; full-screen scrolling in webtoon mode |
| `Space` | Next page; scroll down one screen in webtoon mode |
| `Home` / `End` | First / last page |
| `Esc` | Return to the library or close a dialog |
| `Ctrl` + mouse wheel | Zoom inside the reader |
| `Ctrl` + `D` | Toggle the diagnostics panel |

---

## 📋 Feature overview

- ✅ CBZ / CBR / CB7 / CBT / ZIP / RAR / 7Z / TAR
- ✅ PDF / EPUB / FB2
- ✅ Image folders and single images
- ✅ JPG / PNG / WEBP / AVIF / GIF / BMP / TIFF
- ✅ Single-page / double-page / continuous webtoon modes
- ✅ Normal left-to-right / Japanese right-to-left reading
- ✅ Page-flip / slide / no-animation transitions
- ✅ Pinch-to-zoom and `Ctrl + mouse wheel` zoom
- ✅ Natural webtoon height and windowed loading
- ✅ Auto-play
- ✅ Immersive reading and window dragging
- ✅ Automatic reading-progress saving
- ✅ Automatic and custom covers
- ✅ Natural sorting and manual drag-and-drop library ordering
- ✅ Batch import, hiding and removal management
- ✅ 11 interface locales and system-language following
- ✅ Installer and portable builds
- ✅ Crash logs, error pages and retry handling
- ✅ Fully local operation with no user-data uploads

---

## 📱 Mobile

🚧 **The Android version is in development (native Kotlin + Jetpack Compose).**

EasyComic currently provides a Windows desktop app. The native Android version is being developed to reproduce the desktop visual style, reading modes and local-library experience, with performance optimizations for mid-range and low-end devices. iOS is not currently scheduled.

---

## 🛠️ Technology stack

- Desktop: **Electron 31 + React 18 + TypeScript 5 + Vite 5**
- Documents and images: **PDF.js, JSZip, 7zip-min, UTIF**
- Android: **Kotlin + Jetpack Compose**

---

## 🤝 Contributing

Issues, feature suggestions and pull requests are welcome.

Start development mode with:

```bash
npm run electron:dev
```

---

## 📄 Copyright and license

Copyright © 2025 [MoonCore-Dev](https://github.com/MoonCore-Dev). This project is licensed under the [GNU General Public License v3.0](LICENSE).

Anyone may use, modify and distribute this software, but derivative projects must also be released under GPL v3.

---

## ⚖️ Disclaimer

**This software is intended only for reading comics you legally own. It does not provide any comic resources and does not encourage or support piracy. You are responsible for any legal risk arising from reading unauthorized content; the developer accepts no liability.**

---

<div align="center">

**EasyComic makes comics simple.**

⭐ If this project helps you, please consider giving it a Star!

</div>
