# Mythos Code 1.4.0

Windows x64 build: NSIS installer, portable executable and SHA-256 checksums.

## Runner

- The model asks for actions. The Rust Runner validates each action and performs it inside the selected project folder.
- Supported operations: read a file, create a file, edit a file, delete a file, make a folder, move or rename, list a folder, search the project, run a command, install dependencies, run tests, build, download a file and unpack an archive.
- Every operation returns a structured result: `ok`, the operation name, the duration and the real data or the real error.
- Commands run from the project root. On Windows the backend is `cmd.exe /D /S /C`. On other systems it is `/bin/sh -c`.
- Timeouts stop the process tree. Output is capped at 128 KiB per stream. Stop cancels the running command.
- Downloads are checked for status, size and result. A downloaded file is never executed. Archives are unpacked with a path check, a size limit and no links.
- Every operation writes an audit line to `runner-audit.jsonl` in the app data folder.

## Permissions

- Ask everything: a dialog before each protected project operation.
- Ask important: reads and ordinary edits run; deletes, moves, commands, downloads and archives need approval.
- Full access: no repeated prompts inside the project. The workspace boundary, protected paths, secret names, symlink refusal and command limits still apply.
- The front end and Rust keep the same mode. Changing the mode sends it to Rust immediately.

## Requests

- Single Request: one ordinary Code task makes exactly one model request. Runner work is local and costs none.
- Agent Mode: a separate switch for each saved key. Every adaptive step is one real request, and the reply shows the real count.
- A chain participant makes one request in normal mode. Example: `!prompt $code $review` makes three requests.
- No hidden retries and no silent follow-up requests.

## New in the interface

- Project chat sidebar: discussion only, with per-project history and panel state.
- `/plan`: an editable plan in the right sidebar. Approve starts the Code agent immediately. Reject starts nothing.
- `@` references: real file content is read into the request.
- Settings → Agents: agents, chains, capabilities and per-key Agent Mode.
- `!code`, `!prompt`, `$agent` and `$chain` commands with one shared autocomplete.

The installer is unsigned, so Windows may show a SmartScreen warning.
