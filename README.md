# Mythos Code

![Version](https://img.shields.io/badge/version-1.2.0-blue)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D6)
![Tauri](https://img.shields.io/badge/Tauri-2-FFC131)
![React](https://img.shields.io/badge/React-19-61DAFB)
![Build](https://img.shields.io/badge/build-GitHub%20Actions-2088FF)

Mythos Code is a Windows desktop app for chat and coding with AI. It keeps one model request per send. It never runs hidden tool loops.

[Download the latest release](https://github.com/alahakbar1120-beep/MythosCode/releases/latest)

## What is new in 1.2.0

- NVIDIA keys now reach the provider. Requests go through the desktop bridge to avoid browser CORS limits.
- Gemini code mode no longer fails with HTTP 400. XHigh is sent as HIGH.
- Empty project folders work in Chat and Code.
- API key tests have a timeout and no longer hang.
- Error text can be selected and copied.
- Personalization settings: style, friendliness, enthusiasm, emoji, visual answers, headings and lists.
- UI scale: 80, 90, 100, 110 and 120 percent.
- Hover tips explain each personalization choice.
- Reduced motion, focus outlines and empty states are improved.

## Features

### Chat

- One Gemini request per message.
- Local history, attachments, instructions and memory cards.
- Multiple named API keys per provider.
- Artifacts and connectors.

### Code

- One structured model response per task.
- Local project files only. The model has no direct filesystem or shell access.
- Apply proposed changes after review.
- Run allowlisted build recipes locally.
- Permission modes: ask everything, ask important, full access.

### Providers

- Gemini
- NVIDIA
- Groq

Each model uses a key from its own provider.

### Personalization

- Base style and tone
- Friendliness
- Enthusiasm
- Emoji use
- Visual answers
- Headings and lists

### Interface

- Theme presets: Graphite, dark and warm variants
- Tone: dark, light, system
- Font: system, serif, mono
- Text size and interface scale
- Motion toggle

## Download and install

1. Open the [Releases page](https://github.com/alahakbar1120-beep/MythosCode/releases).
2. Download `Mythos-Code-1.2.0-Setup.exe` or `Mythos-Code-1.2.0.exe`.
3. Run the installer. The installer is unsigned, so Windows may show a SmartScreen warning.
4. Add an API key in Settings.

## Run locally

Install Node.js 22 and the Rust toolchain for Tauri 2. Then run:

```bash
npm install
npm run build
npm test
npm run tauri -- dev
```

## Build and release

The Windows native build workflow runs frontend tests, builds the frontend, runs Rust tests, and builds the NSIS installer. See `RELEASE-BUILD.md` for details.

## Safety

- Files stay inside the selected project folder.
- The model returns proposals. The app validates paths and applies changes.
- Backups are created for file changes.
- Local builds use allowlisted recipes only.
- No API key is bundled with the installer.

## Links

- [Releases](https://github.com/alahakbar1120-beep/MythosCode/releases)
- [Issues](https://github.com/alahakbar1120-beep/MythosCode/issues)

## In short

- Mythos Code is a Windows desktop app for chat and coding with AI.
- It uses one model request per send.
- It supports Gemini, NVIDIA and Groq keys.
- Code mode edits local projects and runs allowlisted builds.
- Version 1.2.0 adds NVIDIA connectivity, empty folders, personalization, UI scale and polish.
- The installer is unsigned, so Windows may show a SmartScreen warning.