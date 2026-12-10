# Mythos Code

![Version](https://img.shields.io/badge/version-1.5.0-blue)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D6)
![Tauri](https://img.shields.io/badge/Tauri-2-FFC131)
![React](https://img.shields.io/badge/React-19-61DAFB)
![Build](https://img.shields.io/badge/build-GitHub%20Actions-2088FF)

Mythos Code is a Windows desktop app for chat and coding with AI. A normal Code task makes exactly one model request. Agent Mode is an explicit opt-in and counts every request it makes.

[Download the latest release](https://github.com/alahakbar1120-beep/MythosCode/releases/latest)

## What is new in 1.5.0

This version is the 1.4 feature set after an independent quality review, with no new features.

- Images attached in Code now reach the model with the request.
- The model can use `append_file` and `delete_dir`; Rust supported both, the front end blocked them.
- Stop is honest: an answer that arrives after Stop runs no action and is marked as stopped.
- The project chat button is disabled until a project is open.
- Removed the old, unreachable Apply, Undo and Suggested check paths.
- `MYTHOS-RUNNER.md` describes the real behavior.

- Real project Runner in Rust: read, create, edit, delete, move files, list folders, search, run commands, install, test, build, download files and unpack archives.
- Every Runner operation returns a structured result and sends real events to the Activity Log.
- Commands run from the project root through `cmd.exe` on Windows or `/bin/sh` elsewhere. Timeouts, output limits and real cancellation are enforced.
- Single Request stays the default. Agent Mode is a separate switch for each saved provider key and runs a real adaptive loop.
- Project chat sidebar: discussion only, separate history and panel state for each project.
- `/plan` builds an editable implementation plan in the right sidebar. Approve starts the Code agent at once. Reject sends nothing.
- `@` inserts a real project file or folder reference, and the file content is read into the request.
- Settings → Agents: create agents, choose Code or Text type, provider, key, model, reasoning level and capabilities.
- Agent chains: up to five agents, run in order, each with its own provider and model.
- `!code` and `!prompt` change the main role. `$agent` and `$chain` run agents after the main response.
- One autocomplete for `/`, `@`, `$` and `!` with keyboard, mouse and touch selection.
- Every reply shows how many model requests it actually used. Local Runner actions use none.

## Features

### Chat

- One Gemini request per message.
- Local history, attachments, one shared instructions field and AI memory notes.
- Multiple named API keys per provider.
- Generated artifacts (.html, .apk, .exe) with rename and delete.

### Code

- One structured model response per task by default.
- Local project files only. The model asks the Runner; it has no direct filesystem or shell access.
- A real Runner with file operations, commands, tests, builds, downloads and archives.
- Apply proposed changes after review when the model returns a change list.
- Permission modes: ask everything, ask important, full access. All three keep the workspace boundary.
- Project chat, `/plan`, `@` references, agents, chains and `!` roles.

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

- Theme presets: Mythos, Claude and Codex (dark and light tone for each)
- Tone: dark, light, system
- Font: system, serif, mono
- Text size and interface scale
- Motion toggle

## Download and install

1. Open the [Releases page](https://github.com/alahakbar1120-beep/MythosCode/releases).
2. Download `Mythos-Code-1.5.0-Setup.exe` or `Mythos-Code-1.5.0.exe`.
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