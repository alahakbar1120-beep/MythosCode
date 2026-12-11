# Mythos Kiro 1.6.1

Mythos Kiro is a Windows desktop client for the official **Kiro CLI** coding
agent, over **ACP** (Agent Client Protocol). You write one task. Kiro reads the
project, plans, edits files, runs commands, builds, tests and continues until
the task is done. The app shows what the agent does and asks for the same
permissions Kiro asks for.

This branch (`kiro`) is an adaptation of Mythos Code 1.5.0. The original
product and `main` are unchanged. `README.md` still documents Mythos Code only.

## Requirements

- Windows 10 or 11 x64.
- Kiro CLI installed and signed in.
- Node.js 22 and the Rust toolchain only if you build from source.

## Install Kiro CLI and sign in

1. Install Kiro CLI from https://kiro.dev/docs/getting-started/installation/.
   On Windows the installer puts the binary here:
   `C:\Users\<you>\AppData\Local\Kiro-Cli\kiro-cli.exe`.
2. Check the version. If the terminal says *command not found*, the install
   folder is not in `PATH`. Use the full path:

   ```bash
   kiro-cli --version
   "%LOCALAPPDATA%\Kiro-Cli\kiro-cli.exe" --version
   ```

3. Sign in. This opens a browser window:

   ```bash
   kiro-cli login
   ```

4. Optional check that ACP starts. It waits for JSON on stdin, so press
   `Ctrl+C` to leave:

   ```bash
   kiro-cli acp --agent-engine=v3
   ```

The app never reads or copies your Kiro token. The CLI owns the sign-in.

## Connect Mythos Kiro

1. Start Mythos Kiro.
2. Open **Settings → Kiro**.
3. Press **Find again**. The app searches `PATH`, `%USERPROFILE%\.local\bin`,
   `%LOCALAPPDATA%\Programs\Kiro` and `~\.kiro\bin`.
4. If Kiro CLI is not found, paste the full path to `kiro-cli.exe` and press
   **Save**, then **Connect**. On Windows that is usually
   `C:\Users\<you>\AppData\Local\Kiro-Cli\kiro-cli.exe`.
5. Press **Connect**. The status turns to *Connected* and shows the real
   version. If it says *signed out*, press **Sign in to Kiro** and finish the
   sign-in in the console window, then **Connect** again.

## Run a task

1. Press **Open folder** and pick the project folder. Kiro works inside this
   folder only.
2. Write the task, for example *Add a settings screen and run the tests*, and
   press Send.
3. Kiro works. The thread shows its messages, and the Activity Log shows every
   tool call it reports.
4. When Kiro asks for permission, the app shows the request and the real
   options Kiro sent: allow once, always allow, reject. Choose one, or cancel.
5. Press **Cancel** to stop the task. Kiro ends the turn with `cancelled`.
6. Press the file button in the header to see the files Kiro changed.

## Credits

Kiro sends a `_kiro.dev/metadata` notification for each turn with
`meteringUsage` in credits. The app adds these values. The header shows the
credits of the whole session; each answer shows the credits of its own turn.
Nothing is estimated from tokens, because the ACP response carries no token
counters.

## What the app uses from ACP

| Method | Used for |
| --- | --- |
| `initialize` | Handshake, capability check, sign-in detection |
| `session/new` | A new task for the selected folder |
| `session/load` | Restore an earlier Kiro session |
| `session/list` | Available sessions |
| `session/prompt` | The task itself |
| `session/cancel` | Cancel the running task |
| `session/update` | Streaming text, tool calls, plans, modes |
| `session/request_permission` | The real permission dialog |
| `session/set_mode`, `session/set_config_option` | Only if Kiro offers modes or options |

The client declares no `fs` and no `terminal` callbacks in `initialize`, so
Kiro does its own file and command work. The app does not reimplement that. It
also never shows a model list or a permission option that Kiro did not send.

## Settings that stay

- Themes: Mythos, Claude, Codex, with dark, light and system tone.
- Font, text size and interface scale.
- Motion, Enter to send, follow the answer.
- Activity log and changed-files toggles.
- Two sounds: task finished and permission requested.
- Local task history and projects.

## Files

```
src-tauri/src/kiro.rs     ACP process, JSON-RPC, credits, trace
src/kiro.ts               Typed bridge to the Rust side
src/acp.ts                Pure ACP helpers (used by the tests)
src/KiroWorkspace.tsx     Task workspace: sessions, activity, permissions
src/SettingsView.tsx      Settings, including the Kiro section
tests/mock-acp.mjs        Mock ACP server, no Kiro account needed
tests/kiro-acp.test.mjs   Protocol tests
```

## Development

```bash
npm install
npx tsc --noEmit
npm test          # protocol tests against the mock server
npm run build
npm run tauri -- dev
```

`npm test` runs against `tests/mock-acp.mjs`. It does not test the real Kiro
CLI. A real check needs an installed and signed-in Kiro CLI.

The ACP trace holds every frame in both directions:

```
%APPDATA%\ai.mythos.kiro\kiro\acp-trace.jsonl
```

Settings → Data shows the exact path.

## Known limits

- The app is an ACP client, not an IDE. There is no editor and no terminal
  panel; Kiro runs commands itself.
- Credits come only from the Kiro metadata notification. The account-wide plan
  balance is not part of ACP; use `kiro-cli` `/usage` for that.
- The Windows installer is unsigned, so Windows may show a SmartScreen warning.
