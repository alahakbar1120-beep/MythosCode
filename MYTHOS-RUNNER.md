# Mythos Code — the local Runner

## What the Runner is

The Runner is a Rust module inside the desktop app. The model never touches the
operating system directly: it asks for an action, the app checks the action
against the permission mode, and the Runner performs it inside the selected
project folder. Every reply shows the real result that came back.

Supported operations: read a file, list a folder, search the project, create or
replace a file, edit one exact text block, delete a file, delete a folder, make
a folder, move or rename, run a command, install dependencies, run tests, build,
download a file, unpack an archive.

## How a task runs

1. Open a real project folder. Without a folder the Runner has nothing to act
   on, so the main role answers as text and says that nothing was applied.
2. Write the request. `/` opens commands, `@` inserts project files, `$` runs an
   agent, `!code` and `!prompt` change the main role.
3. A normal Send makes exactly one model request. The model returns one JSON
   object with actions; the app runs them in order with the Runner. Local
   Runner actions make no model request.
4. Agent Mode, when a key opts in, is an adaptive loop: one real request per
   step, and each request is counted in the reply.
5. `/plan` makes one read-only request and opens an editable plan. Nothing runs
   until you approve it; an approved plan starts the Code agent at once.

## Limits and guards

- Paths must stay inside the project folder. `..`, absolute paths, symlinks and
  protected names are refused.
- Secret names (`.env`, key files, certificates) are refused to the Runner.
- Commands run from the project root through `cmd.exe /D /S /C` on Windows or
  `/bin/sh -c` elsewhere, with secret environment variables removed.
- Command output is capped at 128 KiB per stream and 128 KiB in the audit log.
  A timeout stops the process tree. Stop cancels the running command.
- Downloads check the HTTP status, the size and the saved file. A downloaded
  executable is never started. Archives are unpacked only inside the project,
  without links, with a size and path limit.
- Every operation writes a line to `runner-audit.jsonl` in the app data folder
  and sends real events to the Activity Log.
- Each Code Send uses a one-use request ID in the native backend. A duplicate
  call with the same ID is rejected; there are no automatic retries.

## Permission modes

- **Ask everything** asks for every protected operation, including reads.
- **Ask important** runs reads and ordinary file writes without a prompt.
  Deletes, moves, commands, dependency installs, tests, builds, downloads and
  archive extraction ask each time.
- **Full access** is chosen explicitly in the permission dropdown. It asks
  nothing, but the workspace boundary, protected paths and the limits above
  still apply.

A declined prompt is reported to the model as a refused action, and the run
continues with that information.

## Commands, tests and builds

- `install_dependencies` uses the package manager found in the project:
  `pnpm install`, `npm install --no-audit --no-fund`, `yarn install`,
  `cargo fetch` and similar.
- Package managers may run package lifecycle scripts. There is no sandbox;
  processes run as you, with your file and network permissions.
- `run_tests` and `build_app` use the project's own commands (`npm test`,
  `npm run build`, `cargo test`, `cargo build` and so on). The same permission
  rule applies to each of them.

## Model controls and quotas

The Code model selector uses these model-specific thinking levels:

- Hydrogen: Default, Low, Medium, High, XHigh
- Flash 3.8: Default, Low, Medium, High
- Flash-Lite 3.5: Default, Minimal, Low, Medium, High

The choice maps to Gemini `thinkingConfig.thinkingLevel`; Default omits the
explicit level. API model discovery verifies that the key lists
`generateContent` for the model. It cannot report support for each thinking
level.

Default local protective daily caps are 20 for Hydrogen, 20 for Flash 3.8 and
200 for Flash-Lite 3.5. They are editable and separate by account and model.
These are local app limits, not guaranteed Google quotas; check the Google AI
Studio project limits for the real allowance.

## Clarification and the system prompt

The clarification toggle is in Code settings. When it is off, the system prompt
tells the model to proceed with reasonable assumptions. The system prompt is
rebuilt locally for each Send from the permission mode, the toggle, the agent
instructions and your style preferences. This adds no model requests.

## Project chat

Project chat is discussion only. It receives the project tree, the current task,
the last result and recent Runner activity as text. It has no tools and no write
path, and it cannot start builds or agents.
