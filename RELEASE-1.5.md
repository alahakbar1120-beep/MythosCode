# Mythos Code 1.5.0

Windows x64 build: NSIS installer, portable executable and SHA-256 checksums.

This release is the 1.4 feature set after an independent quality review. It
fixes real defects and corrects the documentation. It adds no new features.

## Fixed

- Images attached in Code are now sent to the model with the request. Before,
  the model only received a text note that an image existed.
- The Runner supports `append_file` and `delete_dir` again. Rust had both
  operations, but the front-end allowlist blocked them, so the model could not
  use them.
- Stop now makes the turn honest: if the answer arrives after you press Stop,
  no action runs and the reply is marked as stopped. A model request that is
  already in flight still cannot be aborted by the provider API.
- The project chat button is disabled until a project is open, and it says why.
- Removed the old "Apply changes", "Undo" and "Suggested check" paths. They
  could not run in 1.4 and one of them wrote files outside the Runner.
- `MYTHOS-RUNNER.md` now describes the real 1.5 behavior: commands, permission
  modes, package-manager scripts and the absence of a sandbox.

## Runner

- The model asks for actions. The Rust Runner validates each action and performs it inside the selected project folder.
- Operations: read, create, append, edit, delete a file, delete a folder, make a folder, move or rename, list, search, run a command, install dependencies, run tests, build, download and unpack an archive.
- Every operation returns a structured result: `ok`, the operation name, the duration and the real data or the real error.
- Commands run from the project root. On Windows the backend is `cmd.exe /D /S /C`. On other systems it is `/bin/sh -c`.
- Timeouts stop the process tree. Output is capped at 128 KiB per stream. Stop cancels the running command.
- Downloads are checked for status, size and result. A downloaded file is never executed. Archives are unpacked with a path check, a size limit and no links.
- Every operation writes an audit line to `runner-audit.jsonl` in the app data folder.

## Permissions

- Ask everything: a dialog before each protected project operation.
- Ask important: reads and ordinary edits run; deletes, moves, commands, downloads and archives need approval.
- Full access: chosen in the permission dropdown. No repeated prompts inside the project, but the workspace boundary, protected paths, secret names, symlink refusal and command limits still apply.
- The front end and Rust keep the same mode. A change is sent to Rust at once.

## Requests

- Single Request: one ordinary Code task makes exactly one model request. Runner work is local and costs none.
- Agent Mode: a separate switch for each saved key. Every adaptive step is one real request, and the reply shows the real count.
- A chain participant makes one request in normal mode.
- No hidden retries and no silent follow-up requests.

## Interface

- Project chat sidebar: discussion only, with per-project history and panel state.
- `/plan`: an editable plan in the right sidebar. Approve starts the Code agent immediately. Reject starts nothing.
- `@` references: real file content is read into the request.
- Settings → Agents: agents, chains, capabilities and per-key Agent Mode.
- `!code`, `!prompt`, `$agent` and `$chain` commands with one shared autocomplete.

The installer is unsigned, so Windows may show a SmartScreen warning.
