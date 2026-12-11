# Mythos Kiro 1.6.1

Windows x64 build: NSIS installer, portable executable and SHA-256 checksums.

## Fixed in 1.6.1

Checked against a real Kiro CLI 3.10.2 on Windows.

- The app now finds the CLI where the Windows installer puts it:
  `%LOCALAPPDATA%\Kiro-Cli\kiro-cli.exe` (also `Kiro-Cli\bin`, `Programs\Kiro-Cli`
  and `%ProgramFiles%\Kiro`).
- Sign-in uses the official ACP `authenticate` request with the method Kiro
  sends (`kiro-login-terminal`), not a hand-built command. The console-window
  login stays as a fallback.
- `loadSession` is read from `initialize`. Kiro CLI 3.10.2 reports
  `loadSession: false`, so the app no longer tries `session/load` on it. A saved
  task then starts a fresh Kiro session instead of failing.
- Settings shows this capability, so the behavior is visible.

Mythos Kiro is the Mythos Code 1.5.0 interface adapted to the official Kiro CLI
coding agent over ACP. Same themes, settings and message rendering; a different
AI engine.

## Kiro integration

- Starts `kiro-cli acp --agent-engine=v3` and speaks JSON-RPC 2.0 over
  stdin/stdout from Rust. The UI stays responsive while the agent works.
- Finds the CLI on `PATH` and in the usual install folders, reads its version
  and reports whether it is signed in. Sign-in opens the official
  `kiro-cli login`; the app never reads or copies a token.
- Uses `initialize`, `session/new`, `session/list`, `session/load`,
  `session/prompt`, `session/cancel` and `session/update`.
- Shows the real `session/request_permission` options Kiro sends. Allow, always
  allow, reject and cancel are answered to Kiro, and a rejection is shown in the
  log.
- Declares no `fs` and no `terminal` client callbacks, so Kiro does its own
  file and command work. The app does not reimplement it.
- Restart-safe: a dead ACP process is reported, waiting calls fail with a clear
  message, and every frame is written to `acp-trace.jsonl`.

## Credits

- Kiro sends `_kiro.dev/metadata` with `meteringUsage` in credits. The app adds
  it per turn and keeps the session total.
- The header shows the session total; each answer shows its own turn cost.
- No estimate from tokens: ACP sends no token counters.

## Removed from 1.5.0

- The Chat mode and every provider path (Gemini, NVIDIA, Groq), API keys and
  key storage.
- Single-request generation, agent presets, chains, `$agent` and `!role`
  commands, `/plan` model planning.
- The local Runner that executed model-supplied file actions.
- Model and provider menus, account panels and per-provider quotas.

## Kept from 1.5.0

- Themes (Mythos, Claude, Codex) with dark, light and system tone, font, text
  size, interface scale and motion.
- Markdown and code rendering with KaTeX, copy and download.
- Activity Log, message meta line, dialogs, toasts and the composer layout.
- Project folder selection, multiple tasks per project, per-task history and
  settings persistence in a new storage namespace.
- Skills and backups on disk are not touched.

## New identity

- Name: Mythos Kiro.
- Identifier: `ai.mythos.kiro`. Storage keys use the `mythokiro.` prefix, so
  Mythos Code data and settings are untouched.
- Icon: a white ghost on a rounded grey square.
- Release tag: `kiro-v1.6.0`.

The installer is unsigned, so Windows may show a SmartScreen warning.
